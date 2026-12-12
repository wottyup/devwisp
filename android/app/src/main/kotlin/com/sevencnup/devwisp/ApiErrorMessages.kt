package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.IOException

/** Validation errors can echo an entire attachment in `input`; never render that payload. */
internal object ApiErrorMessages {
    const val MAX_DISPLAY_CHARS = 512
    private const val MAX_ERROR_BYTES = 32 * 1024

    fun display(message: String): String {
        if (message.length <= MAX_DISPLAY_CHARS) return message
        var end = MAX_DISPLAY_CHARS - 1
        if (message[end - 1].isHighSurrogate()) end--
        return message.substring(0, end) + "…"
    }

    fun read(code: Int, input: InputStream?): String {
        input ?: return fallback(code)
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(4096)
        try {
            while (output.size() <= MAX_ERROR_BYTES) {
                val count = input.read(buffer, 0, minOf(buffer.size, MAX_ERROR_BYTES + 1 - output.size()))
                if (count < 0) break
                if (count > 0) output.write(buffer, 0, count)
            }
        } catch (_: IOException) { return fallback(code) }
        if (output.size() > MAX_ERROR_BYTES) return fallback(code)
        return parse(code, output.toString(Charsets.UTF_8.name()))
    }

    fun parse(code: Int, text: String): String {
        if (text.length > MAX_ERROR_BYTES) return fallback(code)
        val detail = runCatching { JSONObject(text).opt("detail") }.getOrNull()
        val message = when (detail) {
            is String -> detail
            is JSONArray -> (0 until minOf(detail.length(), 3)).mapNotNull { index ->
                (detail.optJSONObject(index)?.opt("msg") as? String)?.takeIf { it.isNotBlank() }?.let(::display)
            }.joinToString("；")
            else -> ""
        }
        return display(message.ifBlank { fallback(code) })
    }

    private fun fallback(code: Int) = when (code) {
        401 -> "配对已失效，请重新输入配对码。"
        409 -> "当前操作与对话状态冲突，请刷新后重试。"
        413 -> "附件太大，无法上传。"
        422 -> "消息或附件不符合要求，请检查大小和格式后重试。"
        else -> "服务器请求失败（HTTP $code）。"
    }
}
