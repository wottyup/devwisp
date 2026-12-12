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

    @Test fun aFailureWhileClosingTheCompletedDestinationIsReportedAsStorageFailure() {
        val server = fixture { socket, _ -> socket.headers(200, content.size); socket.getOutputStream().write(content) }
        var bytes = 0L
        val output = ChatDownloadOutput(object : ByteArrayOutputStream() {
            override fun close() { throw IOException("Disk write failed") }
        })
        val failure = assertThrows(ChatDownloadFailure::class.java) {
            ChatFileTransfer(client).download(server.url, { output }) { count, _ -> bytes = count }
        }
        assertEquals(content.size.toLong(), bytes)
        assertEquals("文件保存失败，请检查存储空间和权限后重试", failure.messageKey)
        assertEquals(1, server.requests.get())
    }

    @Test fun aMissingFinalChunkResumesWithAFreshTicketAndTheSameDestination() {
        val offset = content.size - 1024
        val first = fixture { socket, _ ->
            socket.headers(200, content.size, "ETag: \"original\"\r\n")
            socket.getOutputStream().write(content, 0, offset)
        }
        val second = fixture { socket, headers ->
            assertEquals("bytes=$offset-", headers["range"])
            assertEquals("\"original\"", headers["if-range"])
            assertNull(headers["authorization"])
            socket.headers(206, content.size - offset,
                "ETag: \"original\"\r\nContent-Range: bytes $offset-${content.size - 1}/${content.size}\r\n")
            socket.getOutputStream().write(content, offset, content.size - offset)
        }
        val tickets = AtomicInteger()
        val destinations = AtomicInteger()
        val output = ByteArrayOutputStream()
        val progress = mutableListOf<Long>()
        val bytes = ChatFileTransfer(client).download(
            { if (tickets.incrementAndGet() == 1) first.url else second.url },
            { destinations.incrementAndGet(); output }, { count, _ -> progress.add(count) })
        assertEquals(content.size.toLong(), bytes)
        assertArrayEquals(content, output.toByteArray())
        assertEquals(1, destinations.get())
        assertEquals(2, tickets.get())
        assertEquals(1, first.requests.get())
        assertEquals(1, second.requests.get())
        assertTrue(progress.zipWithNext().all { it.first <= it.second })
    }

    @Test fun ignoredChangedOrIncorrectRangesNeverAppendUnverifiedBytes() {
        val offset = content.size - 1024
        for (scenario in listOf("ignored", "changed", "offset", "total")) {
            val first = fixture { socket, _ ->
                socket.headers(200, content.size, "ETag: \"original\"\r\n")
                socket.getOutputStream().write(content, 0, offset)
            }
            val second = fixture { socket, _ ->
                socket.headers(if (scenario == "ignored") 200 else 206, 1024,
                    "ETag: ${if (scenario == "changed") "\"different\"" else "\"original\""}\r\n" +
                        "Content-Range: bytes ${if (scenario == "offset") offset - 1 else offset}-${content.size - 1}/${content.size + if (scenario == "total") 1 else 0}\r\n")
                socket.getOutputStream().write(content, offset, 1024)
            }
            val tickets = AtomicInteger()
            val output = ByteArrayOutputStream()
            assertThrows(ChatDownloadFailure::class.java) {
                ChatFileTransfer(client).download({ if (tickets.incrementAndGet() == 1) first.url else second.url },
                    { output }) { _, _ -> }
            }
            assertArrayEquals(content.copyOf(offset), output.toByteArray())
            assertEquals(2, tickets.get())
        }
    }

    @Test fun repeatedInterruptionsAreBoundedAndNeverBecomeFalseSuccess() {
        val first = fixture { socket, _ ->
            socket.headers(200, content.size, "ETag: \"original\"\r\n")
            socket.getOutputStream().write(content, 0, 8192)
        }
        val second = fixture { socket, _ ->
            socket.headers(206, content.size - 8192,
                "ETag: \"original\"\r\nContent-Range: bytes 8192-${content.size - 1}/${content.size}\r\n")
            socket.getOutputStream().write(content, 8192, 4096)
        }
        val tickets = AtomicInteger()
        val output = ByteArrayOutputStream()
        assertThrows(IOException::class.java) {
            ChatFileTransfer(client).download({ if (tickets.incrementAndGet() == 1) first.url else second.url },
                { output }) { _, _ -> }
        }
        assertEquals(2, tickets.get())
        assertEquals(12288, output.size())
    }

    @Test fun unknownOrWeakValidatorsCannotResumeAnInterruptedFile() {
        for (etag in listOf("", "ETag: W/\"weak\"\r\n")) {
            val server = fixture { socket, _ ->
                socket.headers(200, content.size, etag)
                socket.getOutputStream().write(content, 0, 8192)
            }
            val tickets = AtomicInteger()
            assertThrows(IOException::class.java) {
                ChatFileTransfer(client).download({ tickets.incrementAndGet(); server.url },
                    { ByteArrayOutputStream() }) { _, _ -> }
            }
            assertEquals(1, tickets.get())
        }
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
