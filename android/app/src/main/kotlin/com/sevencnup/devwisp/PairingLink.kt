package com.sevencnup.devwisp

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** A web-generated, single-use ticket; it is never a saved connection credential. */
internal class PairingLink private constructor(val endpoint: String, val ticket: String) {
    override fun toString() = "PairingLink(endpoint=$endpoint)"

    companion object {
        fun parse(raw: String): PairingLink {
            fun invalid(): Nothing = throw IllegalArgumentException("这不是 DevWisp 配对链接，请在 Web 端设置页面连接管理中重新生成。")
            val value = raw.trim()
            if (value.length > 2048 || value.any { it.isWhitespace() || it.isISOControl() } || '\\' in value) invalid()
            if (!value.startsWith("http://", true) && !value.startsWith("https://", true)) invalid()
            val url = value.toHttpUrlOrNull() ?: invalid()
            if (url.username.isNotEmpty() || url.password.isNotEmpty() || url.encodedPath != "/" || url.query != null) invalid()
            val fragment = url.encodedFragment ?: invalid()
            val ticket = Regex("^pair=([A-Za-z0-9_-]{43})$").matchEntire(fragment)?.groupValues?.get(1) ?: invalid()
            val host = url.host.lowercase().trimEnd('.')
            if (host in setOf("localhost", "127.0.0.1", "::1", "0.0.0.0", "::") || host.endsWith(".localhost") || host.startsWith("127.")) {
                throw IllegalArgumentException("手机无法连接电脑的回环地址，请在 Web 端选择局域网或内网穿透地址后重新生成二维码。")
            }
            // Preserve the QR's actual origin, including the default HTTP port (80).
            val endpoint = url.newBuilder().fragment(null).build().toString().removeSuffix("/")
            return PairingLink(endpoint, ticket)
        }
    }
}

internal class PairingLinkClient(client: OkHttpClient = OkHttpClient()) {
    private val client = client.newBuilder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(12, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).callTimeout(20, TimeUnit.SECONDS).build()

    fun redeem(link: PairingLink): String {
        val body = JSONObject().put("ticket", link.ticket).toString()
            .toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url(link.endpoint + "/api/v1/pair/qr")
            .header("Accept", "application/json").post(body).build()
        try {
            return client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw PairingLinkFailure(when (response.code) {
                    410 -> "二维码已过期或已使用，请在 Web 端重新生成。"
                    404 -> "电脑端尚未启用扫码配对，请更新并重启电脑服务。"
                    422 -> "配对链接无效，请在 Web 端重新生成。"
                    in 300..399 -> "配对地址发生跳转，请在 Web 端使用手机可直接访问的地址重新生成二维码。"
                    else -> "扫码连接失败，请在 Web 端重新生成二维码后重试。"
                })
                val source = response.body?.source() ?: throw PairingLinkFailure("配对结果无效，请在 Web 端重新生成二维码后重试。")
                if (source.request(8193)) throw PairingLinkFailure("配对结果无效，请在 Web 端重新生成二维码后重试。")
                val text = source.readUtf8()
                val token = runCatching { JSONObject(text.orEmpty()).opt("token") as? String }.getOrNull()
                if (token.isNullOrBlank() || token.length > 4096 || token.any { it.isWhitespace() || it.isISOControl() }) {
                    throw PairingLinkFailure("配对结果无效，请在 Web 端重新生成二维码后重试。")
                }
                token
            }
        } catch (error: PairingLinkFailure) {
            throw error
        } catch (_: IOException) {
            // The server may already have consumed this one-use ticket. Never silently retry it.
            throw PairingLinkFailure("无法确认配对结果，请检查网络，并在 Web 端重新生成二维码后重试。")
        }
    }
}

internal class PairingLinkFailure(message: String) : IOException(message)
