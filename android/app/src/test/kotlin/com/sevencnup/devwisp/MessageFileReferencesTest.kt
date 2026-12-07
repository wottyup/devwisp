package com.sevencnup.devwisp

import org.commonmark.node.*
import org.commonmark.parser.Parser
import org.junit.Assert.*
import org.junit.Test

class MessageFileReferencesTest {
    private fun paths(value: String, literal: Boolean = false) = MessageFileReferences.references(value, literal).map { it.path }
    private fun target(path: String, cwd: String? = null) = MessageFileReferences.target(path, cwd)
    private fun links(markdown: String): List<Link> {
        val document = Parser.builder().extensions(listOf(org.commonmark.ext.gfm.tables.TablesExtension.create())).build().parse(markdown)
        MessageFileReferences.linkify(document)
        val links = mutableListOf<Link>()
        document.accept(object : AbstractVisitor() {
            override fun visit(link: Link) { links.add(link); visitChildren(link) }
        })
        return links
    }

    @Test fun recognizesPackagesDocumentsAndUnusualExtensionsWithDirectories() {
        assertEquals(listOf("/qa/中文.apk", "artifacts/output.weird", "archive.tar.gz", "report.pdf"),
            paths("文件：/qa/中文.apk，或 artifacts/output.weird；以及 archive.tar.gz 和 report.pdf。"))
        assertEquals(listOf("src/main.ts", "docs/README.md"), paths("src/main.ts:12:4 docs/README.md#L3-L5"))
    }

    @Test fun retainsExactVisibleRangesAndSeparatesAdjacentReferences() {
        val text = "（/qa/archive.zip） /qa/a.zip and /qa/b.zip。"
        val refs = MessageFileReferences.references(text)
        assertEquals(listOf("/qa/archive.zip", "/qa/a.zip", "/qa/b.zip"), refs.map { text.substring(it.start, it.end) })
        assertEquals(listOf("/qa/build one/release.zip"), paths("/qa/build one/release.zip", true))
    }

    @Test fun decodesExplicitLocalLinksAndKeepsPlusSigns() {
        assertEquals("artifacts/客户端 (1).apk", MessageFileReferences.localPath("artifacts/客户端%20(1).apk", true))
        assertEquals("/tmp/C++ release.zip", MessageFileReferences.localPath("sandbox:/tmp/C++%20release.zip", true))
        assertEquals("C:/Work/output one.zip", MessageFileReferences.localPath("file:///C:/Work/output%20one.zip", true))
        assertEquals("/tmp/release.zip", MessageFileReferences.localPath("file://localhost/tmp/release.zip", true))
        assertEquals("LICENSE", MessageFileReferences.localPath("LICENSE", true))
    }

    @Test fun rejectsRemoteSchemesControlsDirectoriesAndInvalidFileUrls() {
        for (path in listOf("https://example.com/a.zip", "javascript:alert(1)", "data:text/plain,test.zip",
            "javascript%3Aevil.zip", "file://remote/tmp/a.zip", "file://user@/tmp/a.zip", "#section", "docs/", "bad\u0000file.zip", ".", "..")) {
            assertNull(path, MessageFileReferences.localPath(path, true))
        }
        for (path in listOf("example.com", "www.example.com/a.zip", "版本 1.2.3", "docs/", "https://example.com/a.zip")) {
            assertTrue(path, paths(path).isEmpty())
        }
    }

    @Test fun resolvesRelativePathsAgainstEachSourceConversation() {
        assertEquals(MessageFileReferences.Target("/qa/first", "artifacts/release.zip", "release.zip"), target("./artifacts/release.zip", "/qa/first"))
        assertEquals(MessageFileReferences.Target("/qa/second", "artifacts/release.zip", "release.zip"), target("artifacts/release.zip", "/qa/second"))
        assertEquals(MessageFileReferences.Target(null, "release.zip", "release.zip"), target("release.zip"))
    }

    @Test fun resolvesParentAndAbsoluteOutputsWithoutPrefixConfusion() {
        assertEquals(MessageFileReferences.Target("/qa/", "release.zip", "release.zip"), target("../release.zip", "/qa/project"))
        assertEquals(MessageFileReferences.Target("/tmp/", "release.zip", "release.zip"), target("/tmp/release.zip", "/qa/project"))
        assertEquals(MessageFileReferences.Target("/qa/project", "artifacts/release.zip", "release.zip"), target("/qa/project/artifacts/release.zip", "/qa/project"))
        assertEquals(MessageFileReferences.Target("/qa/project-other/", "release.zip", "release.zip"), target("/qa/project-other/release.zip", "/qa/project"))
    }

    @Test fun normalizesWindowsAndRootPathsAndRejectsUnavailableParents() {
        assertEquals(MessageFileReferences.Target("C:/Work", "output one.zip", "output one.zip"), target("c:\\work\\output one.zip", "C:\\Work"))
        assertEquals(MessageFileReferences.Target("/", "file.zip", "file.zip"), target("/file.zip", "/"))
        for (path in listOf("../file.zip", "/", "C:/", "bad\u0000file.zip")) assertNull(path, target(path))
    }

    @Test fun linksProseInlineCodeAndExplicitMarkdownWithoutLosingCodeStyle() {
        val result = links("文件 /tmp/a.zip 和 `artifacts/build one.apk`，[说明](<docs/使用 说明.md>)，[许可](LICENSE)。")
        assertEquals(listOf("/tmp/a.zip", "artifacts/build one.apk", "docs/使用 说明.md", "LICENSE"), result.map { it.destination })
        assertTrue(result[1].firstChild is Code)
        assertEquals("artifacts/build one.apk", (result[1].firstChild as Code).literal)
        assertEquals("说明", (result[2].firstChild as Text).literal)
    }

    @Test fun leavesImagesWebLinksAndBothKindsOfCodeBlockAlone() {
        val result = links("""
            ![image /tmp/image.png](/tmp/image.png)
            [website /tmp/label.zip](https://example.com/a.zip)
            <https://example.com/b.zip>

            ```sh
            cp /tmp/a.zip /tmp/b.zip
            ```

                /tmp/indented.zip
        """.trimIndent())
        assertEquals(listOf("https://example.com/a.zip", "https://example.com/b.zip"), result.map { it.destination })
    }

    @Test fun doesNotDecodeLiteralPercentNamesTwice() {
        val link = links("`artifacts/100%20done.zip`").single()
        assertEquals("artifacts/100%20done.zip", MessageFileReferences.localPath(link.destination, true))
    }

    @Test fun linksFilesInsideTablesAndKeepsExplicitLinkLabels() {
        val result = links("| 文件 | 下载 |\n| --- | --- |\n| `artifacts/客户端.apk` | [压缩包](sandbox:/tmp/release.zip) |")
        assertEquals(listOf("artifacts/客户端.apk", "sandbox:/tmp/release.zip"), result.map { it.destination })
        assertEquals("/tmp/release.zip", MessageFileReferences.localPath(result[1].destination, true))
        assertEquals("压缩包", (result[1].firstChild as Text).literal)
    }

    @Test fun buildsOnlyValidatedOriginRelativeTicketUrls() {
        assertEquals("http://computer:26546/api/v1/codex/workspace/download/a_B-123", MessageFileReferences.ticketUrl(
            "http://computer:26546/", "/api/v1/codex/workspace/download/a_B-123"))
        for (ticket in listOf("https://other/file", "//other/file", "/api/v1/codex/workspace/download/../file",
            "/api/v1/codex/workspace/download/id?token=secret", "/api/v1/codex/workspace/download/id#fragment", "", "/api/v1/codex/workspace/download/id\n")) {
            assertThrows(ticket, IllegalArgumentException::class.java) { MessageFileReferences.ticketUrl("http://computer:26546", ticket) }
        }
    }

    @Test fun enablesOpeningSupportedTextCodeAndImages() {
        for (path in listOf("README", "LICENSE", "docs/使用 说明.md", "src/MAIN.KT", "config.JSON", "index.HTML",
            "assets/logo.svg", "Dockerfile", ".gitignore", ".env", ".env.example", ".env.production.local",
            "photo.PNG", "photo.jpg", "photo.JPEG", "photo.webp", "animation.gif", "C:\\Work\\main.py")) {
            assertTrue(path, MessageFileReferences.canPreview(path))
        }
    }

    @Test fun disablesOpeningInstallersArchivesAndUnsupportedBinaryDocuments() {
        for (path in listOf("setup.exe", "client.APK", "app.aab", "setup.msi", "setup.msix", "disk.dmg",
            "archive.zip", "archive.ZIP", "archive.aip", "archive.7z", "archive.rar", "archive.tar.gz",
            "library.jar", "image.iso", "data.bin", "report.pdf", "report.docx", "sheet.xlsx", "movie.mp4",
            "sound.mp3", "image.avif", "unknown", "output.weird", "")) {
            assertFalse(path, MessageFileReferences.canPreview(path))
        }
    }

    @Test fun decidesPreviewFromTheActualFilenameAndFinalExtension() {
        for (path in listOf("docs.txt/setup.exe", "README.zip", "report.md.apk", ".env.zip", ".env.production.apk",
            "image.png.exe", "C:\\Work.md\\setup.APK", "folder.md/")) {
            assertFalse(path, MessageFileReferences.canPreview(path))
        }
        assertTrue(MessageFileReferences.canPreview("setup.exe.md"))
    }
}
