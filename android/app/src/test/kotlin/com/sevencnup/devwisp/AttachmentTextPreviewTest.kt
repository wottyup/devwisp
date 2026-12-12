package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AttachmentTextPreviewTest {
    @Test fun attachmentOnlyQueuesNeverLayOutTheDocumentBody() {
        val body = "x".repeat(10 * 1024 * 1024)
        val item = JSONObject().put("text", "").put("requestText", body)
            .put("documents", JSONArray().put(JSONObject().put("name", "large.log").put("content", body)))
        assertEquals("", AttachmentTextPreview.queue(item, false))
        assertEquals(body, item.getJSONArray("documents").getJSONObject(0).getString("content"))
        assertEquals(body, item.getString("requestText"))
    }

    @Test fun legacyAndTranslatedQueuePreviewsAreBoundedWithoutChangingThePayload() {
        val original = "原文😀".repeat(2000)
        val item = JSONObject().put("text", "Translation").put("originalText", original)
        assertTrue(AttachmentTextPreview.queue(item, false).length <= 512)
        assertEquals("Translation", AttachmentTextPreview.queue(item, true))
        assertEquals(original, item.getString("originalText"))
        assertTrue(AttachmentTextPreview.queue(JSONObject().put("requestText", original), true).length <= 512)
    }

    @Test fun aTenMegabyteSingleLineCanBeReadInBoundedPagesWithoutLosingCharacters() {
        val text = "x".repeat(TextPreviewPages.PAGE_CHARS - 1) + "😀" + "y".repeat(10 * 1024 * 1024)
        val pages = TextPreviewPages(text)
        val rebuilt = buildString {
            for (index in 0 until pages.count) {
                val page = pages.page(index)
                assertTrue(page.length <= TextPreviewPages.PAGE_CHARS + 1)
                assertFalse(page.first().isLowSurrogate())
                assertFalse(page.last().isHighSurrogate())
                append(page)
            }
        }
        assertEquals(text, rebuilt)
        assertEquals("", TextPreviewPages("").page(0))
        assertThrows(IllegalArgumentException::class.java) { pages.page(pages.count) }
    }
}
