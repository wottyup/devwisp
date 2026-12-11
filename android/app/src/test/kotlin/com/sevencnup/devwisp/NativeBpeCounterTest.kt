package com.sevencnup.devwisp

import org.junit.Assert.*
import org.junit.Test
import java.io.File

class NativeBpeCounterTest {
    companion object {
        private val encoder by lazy { NativeBpeCounter(File("src/main/assets/${NativeBpeCounter.ASSET_PATH}").inputStream()) }
    }
    @Test fun matchesWebTokenizerForChineseEnglishEmojiCodeAndWhitespace() {
        // Reference counts generated with the web js-tiktoken o200k_base encoder, special tokens disabled.
        val fixtures = mapOf("Hello, world!" to 4, "你好，世界！" to 4, "正在思考，稍后回复。" to 8,
            "😀👨‍👩‍👧‍👦🚀" to 14, "function hello(name) { return `Hello \${name}`; }" to 13,
            "THE Quick Brown fox\n jumps\t123456789" to 10,
            "I'm WE'RE can't aeiou Αλφάβητο кириллица हिंदी" to 19,
            "line1\r\n\r\n  indented\t\t\n" to 7, "<|endoftext|>" to 7)
        for ((text, count) in fixtures) assertEquals(text, count, encoder.count(text))
    }
    @Test fun fragmentedWordsAndEmojiMatchWholeText() {
        val stream = StreamingBpeCounter(encoder::count)
        val text = "Hello world! 你好😀"
        var result = 0L
        // Include a split surrogate pair, as transport deltas can split text boundaries.
        for (char in text) result = stream.append(char.toString())
        assertEquals(encoder.count(text).toLong(), result)
    }
    @Test fun longStreamingTextKeepsABoundedTail() {
        val stream = StreamingBpeCounter(encoder::count)
        assertEquals(1125L, stream.append("a".repeat(9000)))
        assertEquals(1250L, stream.append("a".repeat(1000)))
    }
}
