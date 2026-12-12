package com.sevencnup.devwisp

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.io.InterruptedIOException
import java.io.OutputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal class ChatDownloadFailure(val messageKey: String, cause: Exception? = null) : IOException(messageKey, cause)

/** Keep storage failures distinct from interrupted response bodies. */
internal class ChatDownloadOutput(private val output: OutputStream) : OutputStream() {
    override fun write(value: Int) = saving { output.write(value) }
    override fun write(bytes: ByteArray, offset: Int, length: Int) = saving { output.write(bytes, offset, length) }
    override fun flush() = saving { output.flush() }
    override fun close() = saving { output.close() }

    private inline fun saving(action: () -> Unit) {
        try { action() } catch (error: Exception) {
            throw ChatDownloadFailure("文件保存失败，请检查存储空间和权限后重试", error)
        }
    }
}

/** A ticket is consumed once. Retry must prepare a fresh ticket through the paired API. */
internal class ChatFileTransfer(private val client: OkHttpClient = CLIENT) {
    private val canceled = AtomicBoolean(false)
    @Volatile private var call: Call? = null

    fun cancel() { canceled.set(true); call?.cancel() }

    fun download(url: String, output: (Long) -> OutputStream, progress: (Long, Long) -> Unit): Long =
        download({ url }, output, progress, attempts = 1)

    fun download(prepareUrl: () -> String, output: (Long) -> OutputStream, progress: (Long, Long) -> Unit): Long =
        download(prepareUrl, output, progress, attempts = 2)

    private data class Validator(val header: String, val value: String)

    private fun download(prepareUrl: () -> String, output: (Long) -> OutputStream,
                         progress: (Long, Long) -> Unit, attempts: Int): Long {
        var bytes = 0L
        var total = -1L
        var validator: Validator? = null
        var sink: OutputStream? = null
        var outputClosed = false
        try {
            for (attempt in 0 until attempts) {
                checkCanceled()
                val url = prepareUrl() // Every attempt consumes its own fresh, single-use ticket.
                checkCanceled()
                val resumed = bytes > 0
                val request = Request.Builder().url(url).header("Accept-Encoding", "identity").apply {
                    if (resumed) {
                        header("Range", "bytes=$bytes-")
                        header("If-Range", validator!!.value)
                    }
                }.build()
                val active = client.newCall(request)
                call = active
                try {
                    checkCanceled()
                    active.execute().use { response ->
                        val body = response.body ?: throw IOException("Missing download body")
                        if (resumed) {
                            val range = Regex("bytes (\\d+)-(\\d+)/(\\d+)")
                                .matchEntire(response.header("Content-Range").orEmpty())
                            if (response.code != 206 || range == null || range.groupValues[1].toLongOrNull() != bytes ||
                                range.groupValues[2].toLongOrNull() != total - 1 || range.groupValues[3].toLongOrNull() != total ||
                                response.header(validator!!.header) != validator.value ||
                                (body.contentLength() >= 0 && body.contentLength() != total - bytes)) {
                                throw ChatDownloadFailure("下载文件或连接已变化，请点击原文件重新下载")
                            }
                        } else {
                            if (response.code != 200) throw ChatDownloadFailure(if (response.code == 404)
                                "下载链接已失效，请点击原文件重试" else "文件下载失败，请点击原文件重试")
                            total = body.contentLength()
                            validator = response.header("ETag")?.takeIf { it.isNotBlank() && !it.startsWith("W/") }
                                ?.let { Validator("ETag", it) } ?: response.header("Last-Modified")?.takeIf { it.isNotBlank() }
                                ?.let { Validator("Last-Modified", it) }
                            sink = output(total)
                            progress(0, total)
                        }
                        body.byteStream().use { input ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                checkCanceled()
                                val count = input.read(buffer)
                                if (count < 0) break
                                if (count == 0) continue
                                if (total >= 0 && bytes + count > total)
                                    throw ChatDownloadFailure("下载文件大小不符，请点击原文件重试")
                                sink!!.write(buffer, 0, count)
                                bytes += count
                                progress(bytes, total)
                            }
                        }
                        if (total >= 0 && bytes != total) throw IOException("Incomplete download")
                    }
                    break
                } catch (error: IOException) {
                    if (attempt + 1 >= attempts || canceled.get() || error is ChatDownloadFailure ||
                        bytes <= 0 || total <= bytes || validator == null) throw error
                    // Only resume a known, unchanged entity; never append an ignored or invalid Range.
                } finally { call = null }
            }
            checkCanceled()
            sink?.flush()
            outputClosed = true
            sink?.close()
            checkCanceled()
            return bytes
        } catch (error: Exception) {
            if (!outputClosed) {
                try { sink?.close() } catch (closeError: Exception) {
                    error.addSuppressed(closeError)
                }
            }
            throw error
        } finally { call = null }
    }

    private fun checkCanceled() { if (canceled.get()) throw InterruptedIOException("Download canceled") }

    companion object {
        private val CLIENT = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false)
            .retryOnConnectionFailure(false).build()
    }
}
