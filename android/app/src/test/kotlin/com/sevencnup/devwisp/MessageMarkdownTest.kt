package com.sevencnup.devwisp

import org.junit.Assert.*
import org.junit.Test

class MessageMarkdownTest {
    @Test fun textAndCodeKeepTheirOrderAndLiteralSeparators() {
        val parts = MessageMarkdown.splitAssistantMarkdown("Before\n```sh\necho '---'\n```\nAfter")
        assertEquals(3, parts.size)
        assertEquals("Before\n", parts[0].markdown)
        assertEquals("sh", parts[1].language)
        assertEquals("echo '---'", parts[1].code)
        assertEquals("After", parts[2].markdown)
    }

    @Test fun longerFenceCanContainShorterFencesWithoutSplittingCode() {
        val parts = MessageMarkdown.splitAssistantMarkdown("````md\n```kotlin\nval x = 1\n```\n````")
        assertEquals(1, parts.size)
        assertEquals("```kotlin\nval x = 1\n```", parts.single().code)
        assertEquals("md", parts.single().language)
    }

    @Test fun tildeFenceKeepsBackticksAndAcceptsLongerClosingFence() {
        val part = MessageMarkdown.splitAssistantMarkdown("~~~text\n```\nvalue\n~~~~ ").single()
        assertEquals("```\nvalue", part.code)
        assertEquals("text", part.language)
    }

    @Test fun unfinishedStreamPreservesTrailingCodeNewline() {
        val part = MessageMarkdown.splitAssistantMarkdown("```py\nprint(1)\n").single()
        assertEquals("print(1)\n", part.code)
        assertEquals("py", part.language)
        assertFalse(part.fenceClosed)
    }

    @Test fun mermaidFenceRendersOnlyAfterTheClosingFenceArrives() {
        val unfinished = MessageMarkdown.splitAssistantMarkdown("```Mermaid\ngraph LR\n A-->B\n").single()
        val finished = MessageMarkdown.splitAssistantMarkdown("```Mermaid\ngraph LR\n A-->B\n```").single()
        assertFalse(unfinished.fenceClosed)
        assertTrue(finished.fenceClosed)
        assertEquals("Mermaid", finished.language)
        assertEquals("graph LR\n A-->B", finished.code)
    }

    @Test fun emptyCodeBlockIsStillAVisibleCodePart() {
        val part = MessageMarkdown.splitAssistantMarkdown("```\n```").single()
        assertEquals("", part.code)
        assertNull(part.markdown)
    }

    @Test fun fencesHandleCrLfAndIndentedClosingLines() {
        val part = MessageMarkdown.splitAssistantMarkdown("   ```{.kt}\r\nval x = 1\r\n   ```\r\n").first()
        assertEquals("val x = 1", part.code)
        assertEquals("kt", part.language)
    }

    @Test fun fourSpaceIndentAndBackticksInInfoAreNotOpeningFences() {
        val text = "    ```text\nbody\n```bad`info\n"
        val part = MessageMarkdown.splitAssistantMarkdown(text).single()
        assertEquals(text, part.markdown)
        assertNull(part.code)
    }

    @Test fun engineCleanupOnlyChangesOrdinaryText() {
        val text = "Before\n---\n<<<\n\n\nAfter"
        val shared = MessageMarkdown.normalizedMarkdown(text, false)
        val claude = MessageMarkdown.normalizedMarkdown(text, true)
        assertFalse(shared.contains("---"))
        assertTrue(shared.contains("<<<"))
        assertFalse(claude.contains("<<<"))
        assertFalse(claude.contains("\n\n\n"))
        val code = MessageMarkdown.splitAssistantMarkdown("```\n---\n<<<\n```").single().code
        assertEquals("---\n<<<", code)
    }
}
