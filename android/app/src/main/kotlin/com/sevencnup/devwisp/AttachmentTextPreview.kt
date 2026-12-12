package com.sevencnup.devwisp

import org.json.JSONObject

/** Display limits only; attachment and submission contents are never modified. */
internal object AttachmentTextPreview {
    fun queue(item: JSONObject, translated: Boolean): String {
        val text = if (translated) item.optString("text")
            else item.optString("originalText").ifBlank { item.optString("text") }
        val hasAttachments = (item.optJSONArray("documents")?.length() ?: 0) > 0 ||
            (item.optJSONArray("images")?.length() ?: 0) > 0
        val preview = text.ifBlank { if (hasAttachments) "" else item.optString("requestText") }
        if (preview.length <= 512) return preview
        var end = 511
        if (preview[end - 1].isHighSurrogate()) end--
        return preview.substring(0, end) + "…"
    }
}

/** Bound Android text layout even when a document contains a single enormous line. */
internal class TextPreviewPages(private val text: String) {
    val count = if (text.isEmpty()) 1 else (text.length - 1) / PAGE_CHARS + 1
    fun page(index: Int): String {
        require(index in 0 until count)
        var start = index * PAGE_CHARS
        var end = minOf(text.length, start + PAGE_CHARS)
        if (start > 0 && text[start].isLowSurrogate() && text[start - 1].isHighSurrogate()) start--
        if (end < text.length && text[end].isLowSurrogate() && text[end - 1].isHighSurrogate()) end--
        return text.substring(start, end)
    }

    companion object { const val PAGE_CHARS = 16 * 1024 }
}
