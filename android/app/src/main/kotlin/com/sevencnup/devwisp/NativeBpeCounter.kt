package com.sevencnup.devwisp

import java.io.DataInputStream
import java.io.InputStream
import java.util.PriorityQueue
import java.util.regex.Pattern
import java.util.zip.GZIPInputStream

/** Same o200k_base vocabulary as the web worker; used only for estimated receive speed. */
internal class NativeBpeCounter(input: InputStream) {
    companion object {
        // A .gz asset is unpacked and renamed by Android's asset merger. Keep
        // the gzip bytes under a neutral suffix so AssetManager can open them.
        const val ASSET_PATH = "tokenizer/o200k_base.bpe"
    }

    private class Bytes(val data: ByteArray) {
        override fun hashCode() = data.contentHashCode()
        override fun equals(other: Any?) = other is Bytes && data.contentEquals(other.data)
    }
    private val ranks = HashMap<Bytes, Int>(270_000)
    private val pattern: Pattern
    init {
        DataInputStream(GZIPInputStream(input)).use { stream ->
            val expression = ByteArray(stream.readInt().also { require(it in 1..16_384) })
            stream.readFully(expression)
            // Android's ICU regex is Unicode-aware already and rejects the JVM-only
            // UNICODE_CHARACTER_CLASS flag with IllegalArgumentException.
            pattern = Pattern.compile(String(expression, Charsets.UTF_8))
            val size = stream.readInt().also { require(it in 1..250_000) }
            repeat(size) {
                val length = stream.readInt().also { require(it in 1..1024) }
                val rank = stream.readInt()
                val bytes = ByteArray(length); stream.readFully(bytes)
                ranks[Bytes(bytes)] = rank
            }
        }
    }
    fun count(text: String): Int {
        val matcher = pattern.matcher(text)
        var total = 0
        while (matcher.find()) total += pieceCount(matcher.group().toByteArray(Charsets.UTF_8))
        return total
    }
    private data class Merge(val rank: Int, val left: Int, val right: Int, val end: Int)
    private fun pieceCount(bytes: ByteArray): Int {
        if (bytes.isEmpty()) return 0
        if (ranks.containsKey(Bytes(bytes))) return 1
        val size = bytes.size
        val ends = IntArray(size) { it + 1 }
        val next = IntArray(size) { if (it + 1 < size) it + 1 else -1 }
        val previous = IntArray(size) { it - 1 }
        val alive = BooleanArray(size) { true }
        val queue = PriorityQueue<Merge>(compareBy<Merge> { it.rank }.thenBy { it.left })
        fun offer(left: Int) {
            if (left < 0 || !alive[left]) return
            val right = next[left]
            if (right < 0) return
            val rank = ranks[Bytes(bytes.copyOfRange(left, ends[right]))] ?: return
            queue.add(Merge(rank, left, right, ends[right]))
        }
        for (i in 0 until size - 1) offer(i)
        var count = size
        while (queue.isNotEmpty()) {
            val merge = queue.remove()
            val left = merge.left; val right = merge.right
            if (!alive[left] || !alive[right] || next[left] != right || ends[right] != merge.end) continue
            ends[left] = ends[right]; alive[right] = false; next[left] = next[right]
            if (next[right] >= 0) previous[next[right]] = left
            count--
            offer(previous[left]); offer(left)
        }
        return count
    }
}

/** Bound retained text and re-tokenize suffixes so fragmented words are not overcounted. */
internal class StreamingBpeCounter(private val count: (String) -> Int) {
    private var tail = ""
    private var committed = 0L
    fun append(delta: String): Long {
        // Bound even an unusually large individual delta before tokenizing it.
        var offset = 0
        while (offset < delta.length) {
            var end = minOf(offset + 4096, delta.length)
            if (end < delta.length && delta[end - 1].isHighSurrogate()) end--
            tail += delta.substring(offset, end); offset = end
            if (tail.length > 8192) {
                var cut = tail.length - 4096
                val boundary = tail.lastIndexOf(' ', cut)
                if (boundary >= cut - 1024) cut = boundary
                if (tail[cut - 1].isHighSurrogate()) cut--
                committed += count(tail.substring(0, cut)); tail = tail.substring(cut)
            }
        }
        return committed + count(tail)
    }
}
