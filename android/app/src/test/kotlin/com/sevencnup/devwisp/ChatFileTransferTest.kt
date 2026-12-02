package com.sevencnup.devwisp

import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class ChatFileTransferTest {
    private val content = ByteArray(190_231) { (it % 251).toByte() }
    private val client = OkHttpClient.Builder().connectTimeout(1, TimeUnit.SECONDS).readTimeout(250, TimeUnit.MILLISECONDS)
        .followRedirects(false).retryOnConnectionFailure(false).build()
    private val fixtures = mutableListOf<Fixture>()

    @After fun close() {
        fixtures.forEach { it.close() }
        client.connectionPool.evictAll()
        client.dispatcher.executorService.shutdownNow()
    }

    private fun fixture(block: (Socket, Map<String, String>) -> Unit): Fixture = Fixture(block).also { fixtures.add(it) }
    private fun Socket.headers(code: Int, length: Int? = null, extra: String = "") {
        getOutputStream().write(("HTTP/1.1 $code Fixture\r\nConnection: close\r\n" +
            (length?.let { "Content-Length: $it\r\n" } ?: "") + extra + "\r\n").toByteArray())
        getOutputStream().flush()
    }

    @Test fun streamsExactBytesWithMeasuredProgressAndNoPairingCredentials() {
        val server = fixture { socket, headers ->
            assertEquals("identity", headers["accept-encoding"])
            assertNull(headers["authorization"])
            assertNull(headers["cookie"])
            socket.headers(200, content.size)
            socket.getOutputStream().write(content)
        }
        val output = ByteArrayOutputStream()
        val values = mutableListOf<Long>()
        val count = ChatFileTransfer(client).download(server.url, { total -> assertEquals(content.size.toLong(), total); output }) { bytes, total ->
            assertEquals(content.size.toLong(), total)
            values.add(bytes)
        }
        assertEquals(content.size.toLong(), count)
        assertArrayEquals(content, output.toByteArray())
        assertEquals(0L, values.first())
        assertEquals(count, values.last())
        assertTrue(values.zipWithNext().all { it.first <= it.second })
        assertEquals(1, server.requests.get())
    }

    @Test fun aTruncatedResponseNeverReturnsSuccessOrSilentlyRetriesTheTicket() {
        val server = fixture { socket, _ -> socket.headers(200, content.size); socket.getOutputStream().write(content, 0, 8192) }
        val output = ByteArrayOutputStream()
        assertThrows(IOException::class.java) { ChatFileTransfer(client).download(server.url, { output }) { _, _ -> } }
        assertEquals(8192, output.size())
        assertEquals(1, server.requests.get())
    }

    @Test fun expiredTicketsFailBeforeCreatingADestination() {
        val server = fixture { socket, _ -> socket.headers(404, 0) }
        val failure = assertThrows(ChatDownloadFailure::class.java) {
            ChatFileTransfer(client).download(server.url, { error("Must not create a destination for an error response") }) { _, _ -> }
        }
        assertEquals("下载链接已失效，请点击原文件重试", failure.messageKey)
        assertEquals(1, server.requests.get())
    }

    @Test fun redirectsAreNotDownloadedAsAnExternalFile() {
        val server = fixture { socket, _ -> socket.headers(302, 0, "Location: http://127.0.0.1:9/private\r\n") }
        assertThrows(ChatDownloadFailure::class.java) {
            ChatFileTransfer(client).download(server.url, { error("No output") }) { _, _ -> }
        }
        assertEquals(1, server.requests.get())
    }

    @Test fun anUnknownLengthStillWaitsForEofAndCountsActualBytes() {
        val server = fixture { socket, _ -> socket.headers(200); socket.getOutputStream().write(content) }
        val output = ByteArrayOutputStream()
        assertEquals(content.size.toLong(), ChatFileTransfer(client).download(server.url, { total -> assertEquals(-1L, total); output }) { _, _ -> })
        assertArrayEquals(content, output.toByteArray())
    }

    @Test fun zeroByteFilesAreValidCompletedTransfers() {
        val server = fixture { socket, _ -> socket.headers(200, 0) }
        assertEquals(0L, ChatFileTransfer(client).download(server.url, { ByteArrayOutputStream() }) { _, _ -> })
    }

    @Test fun cancelingAnActiveTransferClosesOutputWithoutSuccess() {
        val server = fixture { socket, _ -> socket.headers(200, content.size); socket.getOutputStream().write(content) }
        val transfer = ChatFileTransfer(client)
        var closed = false
        val output = object : ByteArrayOutputStream() { override fun close() { closed = true; super.close() } }
        assertThrows(IOException::class.java) {
            transfer.download(server.url, { output }) { bytes, _ -> if (bytes > 0) transfer.cancel() }
        }
        assertTrue(closed)
        assertEquals(1, server.requests.get())
    }

    @Test fun aStalledBodyFailsWithinTheReadTimeout() {
        val release = CountDownLatch(1)
        val server = fixture { socket, _ -> socket.headers(200, content.size); release.await(2, TimeUnit.SECONDS) }
        try {
            assertThrows(IOException::class.java) { ChatFileTransfer(client).download(server.url, { ByteArrayOutputStream() }) { _, _ -> } }
            assertEquals(1, server.requests.get())
        } finally { release.countDown() }
    }

    private class Fixture(handle: (Socket, Map<String, String>) -> Unit) : Closeable {
        private val listener = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        val url = "http://127.0.0.1:${listener.localPort}/one-use-ticket"
        val requests = AtomicInteger()
        @Volatile private var failure: Throwable? = null
        private val worker = thread(name = "chat-download-fixture", isDaemon = true) {
            while (!listener.isClosed) {
                val socket = try { listener.accept() } catch (_: IOException) { break }
                try {
                    socket.use {
                        val reader = it.getInputStream().bufferedReader()
                        reader.readLine()
                        val headers = mutableMapOf<String, String>()
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                            headers[line.substringBefore(':').lowercase()] = line.substringAfter(':').trim()
                        }
                        requests.incrementAndGet()
                        handle(it, headers)
                    }
                } catch (_: IOException) { socket.close() }
                catch (error: Throwable) { failure = error; socket.close() }
            }
        }
        override fun close() {
            listener.close()
            worker.join(3000)
            failure?.let { throw AssertionError("Fixture failed", it) }
        }
    }
}
