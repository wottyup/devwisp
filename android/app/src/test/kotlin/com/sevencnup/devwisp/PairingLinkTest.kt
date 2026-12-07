package com.sevencnup.devwisp

import com.google.zxing.BinaryBitmap
import com.google.zxing.MultiFormatReader
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import okhttp3.Dns
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.io.Closeable
import java.net.InetAddress
import java.net.Proxy
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class PairingLinkTest {
    private val ticket = "A".repeat(43)
    private var server: Fixture? = null
    private val http = OkHttpClient.Builder().dns(object : Dns {
        override fun lookup(hostname: String) = listOf(InetAddress.getLoopbackAddress())
    })
        .proxy(Proxy.NO_PROXY).connectTimeout(2, TimeUnit.SECONDS).build()

    @After fun close() {
        server?.close()
        http.connectionPool.evictAll()
        http.dispatcher.executorService.shutdownNow()
    }

    @Test fun webQrCodeCanBeReadByTheAppDecoder() {
        // Rasterized with the Web's qrcode package; text pixels avoid desktop-only ImageIO on Android.
        val rows = javaClass.getResourceAsStream("/web-pairing-qr.txt")!!.bufferedReader().use { it.readLines() }
        val pixels = rows.joinToString("").map { if (it == '#') 0xff000000.toInt() else 0xffffffff.toInt() }.toIntArray()
        val decoded = MultiFormatReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(rows.first().length, rows.size, pixels))))
        val link = PairingLink.parse(decoded.text)
        assertEquals("http://192.168.1.8:26546", link.endpoint)
        assertEquals(ticket, link.ticket)
    }

    @Test fun keepsWebOriginAndDefaultPortsInsteadOfInventingAnAppPort() {
        assertEquals("http://192.168.1.8", PairingLink.parse("http://192.168.1.8/#pair=$ticket").endpoint)
        assertEquals("https://example.com", PairingLink.parse("https://example.com:443/#pair=$ticket").endpoint)
        assertEquals("http://[fd00::8]:26546", PairingLink.parse("http://[fd00::8]:26546/#pair=$ticket").endpoint)
        assertEquals("https://tunnel.example.com", PairingLink.parse(" https://tunnel.example.com/#pair=$ticket \n").endpoint)
    }

    @Test fun rejectsOtherLinksAndCredentialsBeforeAnyRequest() {
        for (raw in listOf(
            "https://example.com", "https://example.com/#pair=short", "javascript:alert(1)",
            "https://user:password@example.com/#pair=$ticket", "https://example.com/path#pair=$ticket",
            "https://example.com/?redirect=evil#pair=$ticket", "https://example.com/#pair=$ticket&pair=$ticket",
            "https://example.com/#other=1&pair=$ticket", "https://example.com/#pair=${"%41".repeat(43)}",
            "https://example.com/#pair=$ticket\nextra", "https://example.com\\other/#pair=$ticket",
        )) assertThrows(raw, IllegalArgumentException::class.java) { PairingLink.parse(raw) }
    }

    @Test fun rejectsPhoneLoopbackAddresses() {
        for (host in listOf("localhost", "127.0.0.1", "127.1.2.3", "[::1]", "0.0.0.0", "app.localhost")) {
            assertThrows(host, IllegalArgumentException::class.java) { PairingLink.parse("http://$host/#pair=$ticket") }
        }
    }

    @Test fun redeemsTheWebTicketInABodyWithoutExistingCredentials() {
        val fixture = fixture()
        assertEquals("saved_device_token", PairingLinkClient(http).redeem(fixture.link(ticket)))
        val request = fixture.requests.single()
        assertEquals("POST /api/v1/pair/qr HTTP/1.1", request.line)
        assertEquals(ticket, JSONObject(request.body).getString("ticket"))
        assertFalse(request.headers.any { it.startsWith("Authorization:", true) })
        assertFalse(request.line.contains(ticket))
    }

    @Test fun readsAChunkedPairingResponse() {
        val fixture = fixture(chunked = true)
        assertEquals("saved_device_token", PairingLinkClient(http).redeem(fixture.link(ticket)))
    }

    @Test fun expiredOrUsedQrCodeHasAnActionableError() {
        val fixture = fixture(status = 410, body = "{}")
        val error = assertThrows(PairingLinkFailure::class.java) { PairingLinkClient(http).redeem(fixture.link(ticket)) }
        assertTrue(error.message.orEmpty().contains("已过期或已使用"))
        assertEquals(1, fixture.requests.size)
    }

    @Test fun doesNotFollowRedirectsWithTheOneUseTicket() {
        val fixture = fixture(status = 307, extraHeaders = "Location: /other-server\r\n")
        assertThrows(PairingLinkFailure::class.java) { PairingLinkClient(http).redeem(fixture.link(ticket)) }
        assertEquals(1, fixture.requests.size)
        assertFalse(fixture.requests.any { it.line.contains("other-server") })
    }

    @Test fun invalidPairingResponseDoesNotBecomeASavedToken() {
        for (body in listOf("{}", "{\"token\":null}", "{\"token\":\"bad\\ntoken\"}", "x".repeat(9000))) {
            server?.close()
            val fixture = fixture(body = body)
            assertThrows(PairingLinkFailure::class.java) { PairingLinkClient(http).redeem(fixture.link(ticket)) }
        }
    }

    @Test fun lostResponseIsNotSilentlyRetried() {
        val fixture = fixture(dropResponse = true)
        val error = assertThrows(PairingLinkFailure::class.java) { PairingLinkClient(http).redeem(fixture.link(ticket)) }
        assertTrue(error.message.orEmpty().contains("重新生成二维码"))
        assertEquals(1, fixture.requests.size)
    }

    @Test fun ticketIsNotIncludedInDiagnosticString() {
        assertFalse(PairingLink.parse("https://example.com/#pair=$ticket").toString().contains(ticket))
    }

    private fun fixture(status: Int = 200, body: String = "{\"token\":\"saved_device_token\"}", extraHeaders: String = "", chunked: Boolean = false, dropResponse: Boolean = false) =
        Fixture(status, body, extraHeaders, chunked, dropResponse).also { server = it }

    private data class Captured(val line: String, val headers: List<String>, val body: String)

    private class Fixture(private val status: Int, private val response: String, private val extraHeaders: String, private val chunked: Boolean, private val dropResponse: Boolean) : Closeable {
        val requests = CopyOnWriteArrayList<Captured>()
        private val socket = ServerSocket(0, 8, InetAddress.getLoopbackAddress())
        private val worker = thread(isDaemon = true, name = "pairing-test-http") {
            while (!socket.isClosed) {
                try {
                    socket.accept().use { connection ->
                        connection.soTimeout = 3000
                        val input = connection.getInputStream().bufferedReader(Charsets.UTF_8)
                        val first = input.readLine() ?: return@use
                        val headers = mutableListOf<String>()
                        while (true) { val line = input.readLine() ?: break; if (line.isEmpty()) break; headers += line }
                        val length = headers.firstOrNull { it.startsWith("Content-Length:", true) }?.substringAfter(':')?.trim()?.toInt() ?: 0
                        val chars = CharArray(length)
                        var offset = 0
                        while (offset < length) { val count = input.read(chars, offset, length - offset); if (count < 0) break; offset += count }
                        requests += Captured(first, headers, String(chars, 0, offset))
                        if (dropResponse) return@use
                        val bytes = response.toByteArray(Charsets.UTF_8)
                        val framing = if (chunked) "Transfer-Encoding: chunked\r\n" else "Content-Length: ${bytes.size}\r\n"
                        val output = connection.getOutputStream()
                        output.write("HTTP/1.1 $status Test\r\nContent-Type: application/json\r\n${framing}${extraHeaders}Connection: close\r\n\r\n".toByteArray())
                        if (chunked) {
                            output.write("${bytes.size.toString(16)}\r\n".toByteArray()); output.write(bytes); output.write("\r\n0\r\n\r\n".toByteArray())
                        } else output.write(bytes)
                        output.flush()
                    }
                } catch (error: Exception) { if (!socket.isClosed) throw error }
            }
        }
        fun link(ticket: String) = PairingLink.parse("http://computer.test:${socket.localPort}/#pair=$ticket")
        override fun close() { socket.close(); worker.join(3500) }
    }
}
