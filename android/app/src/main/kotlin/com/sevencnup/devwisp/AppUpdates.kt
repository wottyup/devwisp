package com.sevencnup.devwisp

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject
import java.util.concurrent.TimeUnit

internal fun parseAppVersion(value: String): List<Int>? {
    val match = Regex("^v?(\\d+)\\.(\\d+)\\.(\\d+)(?:-(dev|beta)\\.(\\d+))?$").matchEntire(value) ?: return null
    val numbers = (1..3).map { match.groupValues[it].toIntOrNull() ?: return null }
    val stage = when (match.groupValues[4]) { "dev" -> 0; "beta" -> 1; else -> 2 }
    val sequence = if (match.groupValues[5].isEmpty()) 0 else match.groupValues[5].toIntOrNull() ?: return null
    return numbers + listOf(stage, sequence)
}

internal fun compareAppVersions(left: String, right: String): Int {
    val a = parseAppVersion(left) ?: return -1
    val b = parseAppVersion(right) ?: return 1
    for (index in a.indices) {
        val difference = a[index].compareTo(b[index])
        if (difference != 0) return difference
    }
    return 0
}

// Prefer the public APK name; retain old names for historical releases and saved downloads.
internal fun appUpdateFilenames(version: String): List<String> = listOf(
    "devwisp-android-$version.apk", "devwisp-android-$version-debug.apk",
)

internal fun isAppUpdateUrl(version: String, filename: String, value: String): Boolean {
    val url = value.toHttpUrlOrNull() ?: return false
    return parseAppVersion(version) != null && filename in appUpdateFilenames(version) &&
        url.scheme == "https" && url.username.isEmpty() && url.password.isEmpty() && url.fragment == null
}

internal fun isGitHubUpdateUrl(version: String, filename: String, value: String): Boolean {
    val url = value.toHttpUrlOrNull() ?: return false
    val parts = url.pathSegments
    return isAppUpdateUrl(version, filename, value) && url.host == "github.com" && url.port == 443 &&
        url.query == null && parts.size == 6 && parts.take(4) == listOf("wottyup", "devwisp", "releases", "download") &&
        parts[4] in listOf(version, "v$version") && parts[5] == filename
}

internal data class PublishedAppUpdate(val version: String, val downloadUrl: String)

/** The project API chooses the release. Package metadata is fetched only after Download is selected. */
internal class AppUpdates(private val client: OkHttpClient = CLIENT) {
    fun latest(currentVersion: String): PublishedAppUpdate? {
        val request = Request.Builder().url(VERSION_CHECK_URL)
            .header("Accept", "application/json")
            .header("User-Agent", "DevWisp-Android/$currentVersion")
            .header("Cache-Control", "no-cache")
            .build()
        return client.newCall(request).execute().use { response ->
            if (response.code in listOf(403, 429)) throw AppUpdateFailure("更新请求受限，请稍后重试")
            if (!response.isSuccessful) throw AppUpdateFailure("更新服务暂时不可用，请稍后重试")
            val body = try { JSONObject(response.body?.string().orEmpty()) }
                catch (_: org.json.JSONException) { throw AppUpdateFailure("更新版本信息无效，请稍后重试") }
            parseLatest(body, currentVersion)
        }
    }

    fun packageFor(release: PublishedAppUpdate): AppUpdateSpec {
        if (parseAppVersion(release.version) == null) throw AppUpdateFailure("更新版本信息无效，请稍后重试")
        val data = packageRelease("v${release.version}") ?: packageRelease(release.version)
            ?: throw AppUpdateFailure("安装包已不可用，请重新检查更新")
        val spec = parsePackage(data, release.version)
        if (release.downloadUrl.isEmpty()) return spec
        if (!isAppUpdateUrl(spec.version, spec.filename, release.downloadUrl)) {
            throw AppUpdateFailure("更新安装包信息不完整，请稍后重试")
        }
        // Mirror bytes must still match the original release's size and SHA-256.
        return spec.copy(url = release.downloadUrl)
    }

    private fun packageRelease(tag: String): JSONObject? {
        val request = Request.Builder().url("$PACKAGE_RELEASE_URL/$tag")
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "DevWisp-Android")
            .header("Cache-Control", "no-cache")
            .build()
        return client.newCall(request).execute().use { response ->
            if (response.code == 404) return@use null
            if (response.code in listOf(403, 429)) throw AppUpdateFailure("更新请求受限，请稍后重试")
            if (!response.isSuccessful) throw AppUpdateFailure("更新服务暂时不可用，请稍后重试")
            try { JSONObject(response.body?.string().orEmpty()) }
                catch (_: org.json.JSONException) { throw AppUpdateFailure("更新安装包信息不完整，请稍后重试") }
        }
    }

    companion object {
        const val VERSION_CHECK_URL = "https://sevencn.com/api/projects/version-check?name=devwisp"
        private const val PACKAGE_RELEASE_URL = "https://api.github.com/repos/wottyup/devwisp/releases/tags"
        private val CLIENT = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS).callTimeout(30, TimeUnit.SECONDS)
            .followSslRedirects(false).build()

        internal fun parseLatest(body: JSONObject, currentVersion: String): PublishedAppUpdate? {
            val current = parseAppVersion(currentVersion) ?: throw IllegalArgumentException("Invalid current app version")
            val version = (body.opt("latest_version") as? String)?.trim()?.removePrefix("v")
                ?: throw AppUpdateFailure("更新版本信息无效，请稍后重试")
            if (version.isEmpty()) return null
            val parsed = parseAppVersion(version) ?: throw AppUpdateFailure("更新版本信息无效，请稍后重试")
            if (parsed[3] < current[3]) return null
            return PublishedAppUpdate(version, (body.opt("download_url") as? String).orEmpty().trim())
        }

        internal fun parsePackage(release: JSONObject, version: String): AppUpdateSpec {
            val parsed = parseAppVersion(version) ?: throw AppUpdateFailure("更新安装包信息不完整，请稍后重试")
            if (release.optBoolean("draft", false) || release.optString("tag_name").removePrefix("v") != version ||
                (parsed[3] == 2 && release.optBoolean("prerelease", false))) {
                throw AppUpdateFailure("更新安装包信息不完整，请稍后重试")
            }
            val rawAssets = release.optJSONArray("assets")
            val assets = (0 until (rawAssets?.length() ?: 0)).mapNotNull { rawAssets?.optJSONObject(it) }
            val asset = appUpdateFilenames(version).firstNotNullOfOrNull { filename ->
                assets.firstOrNull { it.optString("name") == filename }
            }
                ?: throw AppUpdateFailure("更新安装包信息不完整，请稍后重试")
            val filename = asset.optString("name")
            val url = asset.optString("browser_download_url")
            val digest = asset.optString("digest")
            val size = asset.optLong("size", -1)
            if (asset.optString("state") != "uploaded" || size <= 0 ||
                !digest.matches(Regex("sha256:[0-9a-f]{64}")) || !isGitHubUpdateUrl(version, filename, url)) {
                throw AppUpdateFailure("更新安装包信息不完整，请稍后重试")
            }
            return AppUpdateSpec(version, filename, size, digest.removePrefix("sha256:"), url)
        }
    }
}
