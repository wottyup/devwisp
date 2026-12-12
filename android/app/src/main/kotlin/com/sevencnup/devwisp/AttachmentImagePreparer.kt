package com.sevencnup.devwisp

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.roundToInt

internal class AttachmentReadCancellation {
    val provider = CancellationSignal()
    val api = RemoteApiCancellation()
    private val canceled = AtomicBoolean(false)
    @Volatile private var input: InputStream? = null
    val isCanceled get() = canceled.get()

    fun cancel() {
        canceled.set(true)
        api.cancel()
        provider.cancel()
        runCatching { input?.close() }
    }

    fun check() {
        if (isCanceled || Thread.currentThread().isInterrupted) throw InterruptedIOException("Attachment canceled")
    }

    fun <T> reading(stream: InputStream, action: (InputStream) -> T): T = stream.use {
        input = it
        try { check(); action(it) } finally { input = null }
    }

    fun open(resolver: ContentResolver, uri: Uri): InputStream {
        check()
        val descriptor = resolver.openAssetFileDescriptor(uri, "r", provider)
            ?: throw IOException("无法读取所选附件")
        return try { descriptor.createInputStream() } catch (error: Exception) { descriptor.close(); throw error }
    }
}

internal data class PreparedAttachmentImage(
    val bytes: ByteArray, val mediaType: String, val thumbnail: ByteArray, val optimized: Boolean,
)

/** Spool once, decode at a bounded size, and keep the user's original file untouched. */
internal object AttachmentImagePreparer {
    const val MAX_UPLOAD_BYTES = 8 * 1024 * 1024
    private const val MAX_DIMENSION = 3072

    fun prepare(resolver: ContentResolver, uri: Uri, cacheDir: File, cancel: AttachmentReadCancellation,
                progress: (String, Long) -> Unit): PreparedAttachmentImage {
        val file = File.createTempFile("attachment-image-", ".tmp", cacheDir)
        try {
            cancel.reading(cancel.open(resolver, uri)) { input ->
                file.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var count = 0L
                    while (true) {
                        cancel.check()
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        count += read
                        progress("正在读取图片…", count)
                    }
                }
            }
            cancel.check()
            val header = file.inputStream().use { it.readNBytesCompat(64) }
            val mediaType = ImageMediaType.detect(header)
            if (file.length() <= MAX_UPLOAD_BYTES && mediaType in ImageMediaType.uploadSupported) {
                val thumbnail = decode(file, 160)
                try {
                    cancel.check()
                    return PreparedAttachmentImage(file.readBytes(), mediaType!!, encode(thumbnail,
                        if (thumbnail.hasAlpha()) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 85), false)
                } finally { thumbnail.recycle() }
            }
            if (mediaType == "image/gif") throw IOException("动图过大，暂不能自动压缩，请选择较小的动图或静态图片。")
            progress("正在优化图片…", 0)
            var bitmap = decode(file, MAX_DIMENSION)
            try {
                cancel.check()
                val alpha = bitmap.hasAlpha()
                val format = if (alpha) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY
                    else @Suppress("DEPRECATION") Bitmap.CompressFormat.WEBP
                } else Bitmap.CompressFormat.JPEG
                for (quality in intArrayOf(90, 82, 74)) {
                    cancel.check()
                    val bytes = encode(bitmap, format, quality)
                    if (bytes.size <= MAX_UPLOAD_BYTES) {
                        val thumbnail = scaled(bitmap, 160)
                        try {
                            cancel.check()
                            return PreparedAttachmentImage(bytes, if (alpha) "image/webp" else "image/jpeg",
                                encode(thumbnail, if (alpha) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 85), true)
                        } finally { if (thumbnail !== bitmap) thumbnail.recycle() }
                    }
                    val smaller = scaled(bitmap, (max(bitmap.width, bitmap.height) * .8f).roundToInt())
                    if (smaller !== bitmap) { bitmap.recycle(); bitmap = smaller }
                }
                throw IOException("图片优化失败，请选择其他图片后重试。")
            } finally { bitmap.recycle() }
        } finally { file.delete() }
    }

    private fun decode(file: File, dimension: Int): Bitmap {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
                val ratio = minOf(1.0, dimension.toDouble() / max(info.size.width, info.size.height))
                decoder.setTargetSize(max(1, (info.size.width * ratio).roundToInt()), max(1, (info.size.height * ratio).roundToInt()))
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IOException("手机无法解码所选图片")
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / sample > dimension) sample *= 2
        val decoded = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IOException("手机无法解码所选图片")
        val orientation = runCatching { ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }.getOrDefault(1)
        val matrix = Matrix().apply {
            when (orientation) {
                2 -> setScale(-1f, 1f)
                3 -> setRotate(180f)
                4 -> setScale(1f, -1f)
                5 -> { setRotate(90f); postScale(-1f, 1f) }
                6 -> setRotate(90f)
                7 -> { setRotate(-90f); postScale(-1f, 1f) }
                8 -> setRotate(-90f)
            }
        }
        if (matrix.isIdentity) return decoded
        return try { Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true) }
            finally { decoded.recycle() }
    }

    private fun scaled(bitmap: Bitmap, dimension: Int): Bitmap {
        val ratio = minOf(1.0, dimension.toDouble() / max(bitmap.width, bitmap.height))
        if (ratio == 1.0) return bitmap
        return Bitmap.createScaledBitmap(bitmap, max(1, (bitmap.width * ratio).roundToInt()),
            max(1, (bitmap.height * ratio).roundToInt()), true)
    }

    private fun encode(bitmap: Bitmap, format: Bitmap.CompressFormat, quality: Int): ByteArray {
        val output = ByteArrayOutputStream()
        if (!bitmap.compress(format, quality, output)) throw IOException("图片优化失败，请重试")
        return output.toByteArray()
    }

    private fun InputStream.readNBytesCompat(maximum: Int): ByteArray {
        val bytes = ByteArray(maximum)
        var offset = 0
        while (offset < maximum) {
            val count = read(bytes, offset, maximum - offset)
            if (count < 0) break
            offset += count
        }
        return bytes.copyOf(offset)
    }
}
