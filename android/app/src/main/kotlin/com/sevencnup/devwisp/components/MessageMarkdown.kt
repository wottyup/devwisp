package com.sevencnup.devwisp

/** Shared native Markdown segmentation. Code fences preserve their original content. */
internal object MessageMarkdown {
    private val assistantSeparatorLines = Regex("(?m)^[\\t ]*(?:[-_\\u2500\\u2501\\u2550\\u2014][\\t ]*){3,}(?:\\r?\\n|$)")
    private val assistantExcessBlankLines = Regex("\\n(?:[\\t ]*\\n){2,}")
    private val claudeStrayAngleLines = Regex("(?m)^[\\t ]*(?:<{1,3}|>{1,3})[\\t ]*(?:\\r?\\n|$)")

    data class AssistantMarkdownPart(
        val markdown: String? = null,
        val code: String? = null,
        val language: String = "",
        val fenceClosed: Boolean = true,
    )

    fun normalizedMarkdown(text: String, claudeFormatting: Boolean): String {
        var markdown = text.replace(assistantSeparatorLines, "")
        if (claudeFormatting) markdown = markdown.replace(claudeStrayAngleLines, "")
        return markdown.replace(assistantExcessBlankLines, "\n\n").trim()
    }

    fun splitAssistantMarkdown(text: String): List<AssistantMarkdownPart> {
        val parts = mutableListOf<AssistantMarkdownPart>()
        val markdown = StringBuilder()
        var code: StringBuilder? = null
        var fenceCharacter: Char? = null
        var fenceLength = 0
        var language = ""

        fun flushMarkdown() {
            if (markdown.isNotEmpty()) parts += AssistantMarkdownPart(markdown = markdown.toString())
            markdown.setLength(0)
        }

        fun openingFence(line: String): Pair<String, String>? {
            val indentation = line.takeWhile { it == ' ' }.length
            if (indentation > 3) return null
            val remainder = line.drop(indentation)
            val character = remainder.firstOrNull()?.takeIf { it == '`' || it == '~' } ?: return null
            val length = remainder.takeWhile { it == character }.length
            if (length < 3) return null
            val info = remainder.drop(length)
            if (character == '`' && '`' in info) return null
            val languageName = info.trim().split(Regex("\\s+")).firstOrNull().orEmpty()
                .removePrefix("{.").removeSuffix("}")
            return character.toString().repeat(length) to languageName
        }

        fun closesFence(line: String, character: Char, minimumLength: Int): Boolean {
            val indentation = line.takeWhile { it == ' ' }.length
            if (indentation > 3) return false
            val remainder = line.drop(indentation)
            val runLength = remainder.takeWhile { it == character }.length
            return runLength >= minimumLength && remainder.drop(runLength).all { it == ' ' || it == '\t' }
        }

        val lines = text.split('\n')
        lines.forEachIndexed { index, rawLine ->
            val line = rawLine.removeSuffix("\r")
            val lineEnding = if (index < lines.lastIndex) "\n" else ""
            val currentCode = code
            if (currentCode == null) {
                val opening = openingFence(line)
                if (opening == null) {
                    markdown.append(line).append(lineEnding)
                } else {
                    flushMarkdown()
                    fenceCharacter = opening.first.first()
                    fenceLength = opening.first.length
                    language = opening.second
                    code = StringBuilder()
                }
            } else if (fenceCharacter?.let { closesFence(line, it, fenceLength) } == true) {
                parts += AssistantMarkdownPart(code = currentCode.toString().removeSuffix("\n"), language = language)
                code = null
                fenceCharacter = null
                fenceLength = 0
                language = ""
            } else {
                currentCode.append(line).append(lineEnding)
            }
        }

        val unfinishedCode = code
        if (unfinishedCode != null) {
            parts += AssistantMarkdownPart(code = unfinishedCode.toString(), language = language, fenceClosed = false)
        } else {
            flushMarkdown()
        }
        return parts
    }
}
