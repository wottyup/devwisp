package com.sevencnup.devwisp

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.io.InterruptedIOException
import java.io.OutputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal class ChatDownloadFailure(val messageKey: String) : IOException(messageKey)

/** A ticket is consumed once. Retry must prepare a fresh ticket through the paired API. */
internal class ChatFileTransfer(private val client: OkHttpClient = CLIENT) {
    private val canceled = AtomicBoolean(false)
    @Volatile private var call: Call? = null

    fun cancel() { canceled.set(true); call?.cancel() }

    fun download(url: String, output: (Long) -> OutputStream, progress: (Long, Long) -> Unit): Long {
        checkCanceled()
        val request = Request.Builder().url(url).header("Accept-Encoding", "identity").build()
        val active = client.newCall(request)
        call = active
        try {
            checkCanceled()
            return active.execute().use { response ->
                if (response.code != 200) throw ChatDownloadFailure(if (response.code == 404)
                    "下载链接已失效，请点击原文件重试" else "文件下载失败，请点击原文件重试")
                val body = response.body ?: throw IOException("Missing download body")
                val total = body.contentLength()
                var bytes = 0L
                output(total).use { sink ->
                    body.byteStream().use { input ->
                        val buffer = ByteArray(64 * 1024)
                        progress(0, total)
                        while (true) {
                            checkCanceled()
                            val count = input.read(buffer)
                            if (count < 0) break
                            if (count == 0) continue
                            if (total >= 0 && bytes + count > total) throw IOException("Oversized download")
                            sink.write(buffer, 0, count)
                            bytes += count
                            progress(bytes, total)
                        }
                    }
                    sink.flush()
                }
                checkCanceled()
                if (total >= 0 && bytes != total) throw IOException("Incomplete download")
                bytes
            }
        } finally { call = null }
    }

    private fun checkCanceled() { if (canceled.get()) throw InterruptedIOException("Download canceled") }

    companion object {
        private val CLIENT = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false)
            .retryOnConnectionFailure(false).build()
    }
}
