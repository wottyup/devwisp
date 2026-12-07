package com.sevencnup.devwisp

import org.commonmark.node.*
import java.net.URI
import java.net.URLDecoder
import java.util.Locale

/** Local references follow the web client's rules; the server validates actual file access. */
internal object MessageFileReferences {
    data class Reference(val start: Int, val end: Int, val path: String)
    data class Target(val cwd: String?, val path: String, val name: String)

    private val previewImages = setOf("png", "jpg", "jpeg", "webp", "gif")
    private val previewText = setOf(
        "txt", "md", "mdx", "markdown", "csv", "tsv", "json", "jsonl", "yaml", "yml", "toml", "xml", "log",
        "html", "htm", "css", "scss", "sass", "less", "svg", "js", "jsx", "mjs", "cjs", "ts", "tsx",
        "py", "pyi", "kt", "kts", "java", "c", "h", "cc", "cpp", "hpp", "cs", "go", "rs", "swift",
        "rb", "php", "sh", "bash", "zsh", "ps1", "bat", "cmd", "sql", "graphql", "gql", "vue", "svelte",
        "ini", "cfg", "conf", "config", "properties", "env", "gradle", "lock", "diff", "patch", "rst", "tex",
    )
    private val previewTextNames = setOf("readme", "license", "licence", "notice", "changelog", "dockerfile", "makefile", "gemfile", ".gitignore", ".gitattributes", ".editorconfig")

    /** Enable Open only for formats supported by the native image/text preview. */
    fun canPreview(path: String): Boolean {
        val name = path.replace('\\', '/').substringAfterLast('/').lowercase(Locale.ROOT)
        val extension = name.substringAfterLast('.', "")
        return name in previewTextNames || extension in previewImages || extension in previewText ||
            Regex("^\\.env(?:\\.(?:local|example|sample|development|production|test|staging)){0,2}$").matches(name)
    }

    private val scheme = Regex("^[a-z][a-z\\d+.-]*:", RegexOption.IGNORE_CASE)
    private val drive = Regex("^[a-z]:[\\\\/]", RegexOption.IGNORE_CASE)
    private val controls = Regex("[\\x00-\\x1f\\x7f]")
    private val extensions = Regex("\\.(?:apk|aab|exe|msi|msix|appx|dmg|pkg|deb|rpm|appimage|zip|7z|rar|tar|gz|bz2|xz|zst|tgz|jar|war|whl|bin|iso|pdf|txt|md|csv|tsv|json|jsonl|yaml|yml|toml|xml|log|docx?|xlsx?|pptx?|odt|ods|png|jpe?g|gif|webp|svg|mp[34]|wav|ogg|flac|webm|mov)$", RegexOption.IGNORE_CASE)
    private fun decode(value: String): String = runCatching {
        URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
    }.getOrDefault(value)

    fun localPath(value: String, explicit: Boolean = false): String? {
        var path = value.trim()
        if (path.isEmpty() || controls.containsMatchIn(path) || path.startsWith('#')) return null
        when {
            path.startsWith("file://", true) -> {
                val uri = runCatching { URI(path) }.getOrNull() ?: return null
                if (!uri.host.isNullOrEmpty() && uri.host != "localhost") return null
                if (uri.rawAuthority != null && uri.host == null) return null
                path = decode(uri.rawPath.orEmpty()).replace(Regex("^/([a-z]:/)", RegexOption.IGNORE_CASE), "$1")
            }
            path.startsWith("sandbox:", true) -> path = decode(path.substring(8))
            else -> {
                if (scheme.containsMatchIn(path) && !drive.containsMatchIn(path)) return null
                if (explicit) path = decode(path)
            }
        }
        path = path.replace(Regex("#L\\d+(?:C\\d+)?(?:-L?\\d+(?:C\\d+)?)?$", RegexOption.IGNORE_CASE), "")
            .replace(Regex(":\\d+(?::\\d+)?$"), "")
        if (path.isEmpty() || controls.containsMatchIn(path) || path.any { it == '<' || it == '>' } || path.endsWith('/') || path.endsWith('\\')) return null
        if (scheme.containsMatchIn(path) && !drive.containsMatchIn(path)) return null
        if (explicit) return path.takeUnless { it == "." || it == ".." }
        val name = path.replace('\\', '/').substringAfterLast('/')
        return path.takeIf {
            ((path.contains('/') || path.contains('\\')) && Regex("\\.[a-z\\d]{1,16}$", RegexOption.IGNORE_CASE).containsMatchIn(name)) ||
                extensions.containsMatchIn(name)
        }
    }

    fun references(value: String, literal: Boolean = false): List<Reference> {
        if (literal && !value.contains('\n') && Regex("^(?:[a-z]:[\\\\/]|[\\\\/]|\\.{1,2}[\\\\/]|[^\\s]+[\\\\/])", RegexOption.IGNORE_CASE).containsMatchIn(value)) {
            localPath(value)?.let { return listOf(Reference(0, value.length, it)) }
        }
        return Regex("[^\\s<>\"'`，。！？；：、“”‘’（）【】]+").findAll(value).mapNotNull { match ->
            val token = match.value.trimStart('(', '[', '{').trimEnd(')', ']', '}', ',', '.', '!', '?', ';', ':')
            if (token.startsWith("www.", true)) return@mapNotNull null
            val path = localPath(token) ?: return@mapNotNull null
            val start = match.range.first + match.value.indexOf(token)
            Reference(start, start + token.length, path)
        }.toList()
    }

    /** Add links to text/inline-code nodes only; links, images and code blocks stay atomic. */
    fun linkify(document: Node) {
        fun visit(node: Node) {
            if (node is Link || node is Image || node is FencedCodeBlock || node is IndentedCodeBlock || node is HtmlBlock || node is HtmlInline) return
            if (node is Text || node is Code) {
                val value = if (node is Text) node.literal else (node as Code).literal
                val refs = references(value, node is Code)
                if (refs.isEmpty()) return
                fun literal(text: String): Node = if (node is Code) Code(text) else Text(text)
                var cursor = 0
                refs.forEach { ref ->
                    if (cursor < ref.start) node.insertBefore(literal(value.substring(cursor, ref.start)))
                    val link = Link(ref.path.replace("%", "%25"), null)
                    link.appendChild(literal(value.substring(ref.start, ref.end)))
                    node.insertBefore(link)
                    cursor = ref.end
                }
                if (cursor < value.length) node.insertBefore(literal(value.substring(cursor)))
                node.unlink()
                return
            }
            var child = node.firstChild
            while (child != null) {
                val next = child.next
                visit(child)
                child = next
            }
        }
        visit(document)
    }

    private fun normalize(value: String): String {
        val path = value.replace('\\', '/')
        val root = when {
            drive.containsMatchIn(path) -> path.take(3)
            path.startsWith("//") -> "//"
            path.startsWith('/') -> "/"
            else -> ""
        }
        val parts = mutableListOf<String>()
        path.drop(root.length).split('/').forEach {
            when (it) {
                "", "." -> Unit
                ".." -> if (parts.isNotEmpty() && parts.last() != "..") parts.removeAt(parts.lastIndex) else if (root.isEmpty()) parts.add(it)
                else -> parts.add(it)
            }
        }
        return root + parts.joinToString("/")
    }

    fun target(path: String, cwd: String?): Target? {
        if (path.isEmpty() || controls.containsMatchIn(path)) return null
        val base = cwd?.let(::normalize)
        val absolute = drive.containsMatchIn(path) || path.startsWith('/') || path.startsWith('\\')
        val resolved = normalize(if (absolute || base.isNullOrEmpty()) path else "$base/$path")
        val name = resolved.substringAfterLast('/')
        if (name.isEmpty() || name == "." || name == ".." || Regex("^[a-z]:$", RegexOption.IGNORE_CASE).matches(name)) return null
        if (!base.isNullOrEmpty()) {
            val prefix = if (base.endsWith('/')) base else "$base/"
            if (resolved.startsWith(prefix, drive.containsMatchIn(base) || base.startsWith("//"))) {
                return Target(base, resolved.drop(prefix.length), name)
            }
        }
        if (drive.containsMatchIn(resolved) || resolved.startsWith('/')) return Target(resolved.substringBeforeLast('/') + "/", name, name)
        if (resolved.startsWith("../")) return null
        return Target(base, resolved, name)
    }

    /** A ticket is an origin-relative, single-use GET; never follow a supplied external URL. */
    fun ticketUrl(endpoint: String, ticket: String): String {
        require(Regex("^/api/v1/codex/workspace/download/[A-Za-z\\d_-]+$").matches(ticket)) { "服务器返回的下载地址无效" }
        return endpoint.trimEnd('/') + ticket
    }
}
