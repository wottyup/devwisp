package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream

class ApiErrorMessagesTest {
    @Test fun validationErrorsShowOnlyMessagesAndNeverEchoAttachmentInput() {
        val response = JSONObject().put("detail", JSONArray().put(JSONObject()
            .put("type", "string_too_long").put("loc", JSONArray(listOf("body", "images", 0, "data")))
            .put("msg", "Image is too large").put("input", "private-attachment-data")))
        assertEquals("Image is too large", ApiErrorMessages.parse(422, response.toString()))
    }

    @Test fun aTenMegabyteErrorResponseIsNotFullyReadOrRendered() {
        val bytes = ("{\"detail\":[{\"msg\":\"too long\",\"input\":\"" + "x".repeat(10 * 1024 * 1024) + "\"}]}").toByteArray()
        val input = ByteArrayInputStream(bytes)
        val message = ApiErrorMessages.read(422, input)
        assertEquals("消息或附件不符合要求，请检查大小和格式后重试。", message)
        assertTrue(bytes.size - input.available() <= 32 * 1024 + 1)
        assertTrue(message.length <= ApiErrorMessages.MAX_DISPLAY_CHARS)
    }

    @Test fun shortServerMessagesArePreservedAndUnexpectedJsonIsNotDisplayed() {
        assertEquals("单张图片不能超过 8 MB", ApiErrorMessages.parse(422, """{"detail":"单张图片不能超过 8 MB"}"""))
        assertEquals("附件太大，无法上传。", ApiErrorMessages.parse(413, "<html>error</html>"))
        assertEquals("服务器请求失败（HTTP 500）。", ApiErrorMessages.parse(500, """{"detail":{"input":"private"}}"""))
    }

    @Test fun everyStatusMessageHasABoundedLayoutWithoutSplittingASurrogatePair() {
        val value = "x".repeat(510) + "😀" + "y".repeat(10 * 1024 * 1024)
        val displayed = ApiErrorMessages.display(value)
        assertTrue(displayed.length <= ApiErrorMessages.MAX_DISPLAY_CHARS)
        assertFalse(displayed.dropLast(1).last().isHighSurrogate())
        assertTrue(displayed.endsWith("…"))
    }

    @Test fun aBrokenErrorResponseKeepsTheKnownHttpFailureInsteadOfAnAmbiguousNetworkError() {
        val input = object : InputStream() { override fun read(): Int = throw IOException("Connection reset") }
        assertEquals("附件太大，无法上传。", ApiErrorMessages.read(413, input))
    }
}
