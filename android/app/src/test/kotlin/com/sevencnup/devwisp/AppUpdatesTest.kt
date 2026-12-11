package com.sevencnup.devwisp

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AppUpdatesTest {
    private val checksum = "a".repeat(64)
    private val version = "0.171.11-beta.1"

    private fun manifest(version: String, url: String = "") = JSONObject()
        .put("latest_version", version).put("download_url", url).put("release_notes", "")

    private fun release(version: String = this.version, legacyName: Boolean = false): JSONObject {
        val name = "devwisp-android-$version${if (legacyName) "-debug" else ""}.apk"
        return JSONObject().put("tag_name", "v$version").put("draft", false).put("prerelease", '-' in version)
            .put("assets", JSONArray().put(JSONObject().put("name", name).put("state", "uploaded")
                .put("size", 123456).put("digest", "sha256:$checksum")
                .put("browser_download_url", "https://github.com/wottyup/devwisp/releases/download/v$version/$name")))
    }

    private fun <T> withUpdates(reply: (Request) -> Pair<Int, String>, action: (AppUpdates, List<Request>) -> T): T {
        val sent = mutableListOf<Request>()
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            sent += request
            val (status, body) = reply(request)
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(status).message("Fixture")
                .body(body.toResponseBody("application/json".toMediaType())).build()
        }.build()
        return try { action(AppUpdates(client), sent) }
        finally { client.connectionPool.evictAll(); client.dispatcher.executorService.shutdownNow() }
    }

    @Test fun versionCheckingUsesOnlyTheProjectApiAndNoPairingCredentials() {
        withUpdates({ 200 to manifest(version).toString() }) { updates, requests ->
            val latest = updates.latest("0.171.9-beta.2")!!
            assertEquals(PublishedAppUpdate(version, ""), latest)
            val sent = requests.single()
            assertEquals(AppUpdates.VERSION_CHECK_URL, sent.url.toString())
            assertEquals("devwisp", sent.url.queryParameter("name"))
            assertEquals("application/json", sent.header("Accept"))
            assertEquals("DevWisp-Android/0.171.9-beta.2", sent.header("User-Agent"))
            assertNull(sent.header("X-GitHub-Api-Version"))
            assertNull(sent.header("Authorization"))
            assertNull(sent.header("Cookie"))
        }
    }

    @Test fun theLiveApiShapeCanReportAnOlderVersionWithoutDownloadingOrLookingUpPackages() {
        withUpdates({ 200 to manifest("0.171.9-beta.1").toString() }) { updates, requests ->
            val latest = updates.latest("0.171.11-dev.1")!!
            assertEquals("0.171.9-beta.1", latest.version)
            assertTrue(compareAppVersions(latest.version, "0.171.11-dev.1") < 0)
            assertEquals(1, requests.size)
        }
    }

    @Test fun betaAndStableInstallsKeepTheirExistingChannels() {
        assertNull(AppUpdates.parseLatest(manifest("0.172.0-dev.1"), "0.171.9-beta.2"))
        assertNull(AppUpdates.parseLatest(manifest("0.172.0-beta.1"), "0.171.9"))
        assertEquals("0.172.0", AppUpdates.parseLatest(manifest("0.172.0"), "0.171.9-beta.2")!!.version)
        assertEquals("0.172.0-beta.1", AppUpdates.parseLatest(manifest("0.172.0-beta.1"), "0.171.11-dev.1")!!.version)
    }

    @Test fun emptyPublicationAndMalformedVersionResponsesAreDistinct() {
        assertNull(AppUpdates.parseLatest(manifest(""), "0.171.9-beta.2"))
        assertEquals(version, AppUpdates.parseLatest(manifest(" v$version "), "0.171.9-beta.2")!!.version)
        for (body in listOf(JSONObject(), manifest("nightly"), manifest("99999999999999999999.1.0"),
            JSONObject().put("latest_version", 172))) {
            val error = assertThrows(AppUpdateFailure::class.java) { AppUpdates.parseLatest(body, "0.171.9-beta.2") }
            assertEquals("更新版本信息无效，请稍后重试", error.messageKey)
        }
    }

    @Test fun aMissingDownloadUrlFallsBackToTheExactVersionedPackageAfterSelection() {
        withUpdates({ 200 to release().toString() }) { updates, requests ->
            val spec = updates.packageFor(PublishedAppUpdate(version, ""))
            assertEquals(version, spec.version)
            assertEquals("devwisp-android-$version.apk", spec.filename)
            assertEquals(checksum, spec.sha256)
            assertEquals(123456L, spec.size)
            val sent = requests.single()
            assertEquals("https://api.github.com/repos/wottyup/devwisp/releases/tags/v$version", sent.url.toString())
            assertNull(sent.header("Authorization"))
            assertNull(sent.header("Cookie"))
            assertTrue(isGitHubUpdateUrl(version, spec.filename, spec.url))
        }
    }

    @Test fun historicalDebugOnlyReleasesRemainDownloadable() {
        withUpdates({ 200 to release(legacyName = true).toString() }) { updates, _ ->
            val spec = updates.packageFor(PublishedAppUpdate(version, ""))
            assertEquals("devwisp-android-$version-debug.apk", spec.filename)
            assertTrue(isGitHubUpdateUrl(version, spec.filename, spec.url))
        }
    }

    @Test fun standardApksArePreferredRegardlessOfAssetOrder() {
        val standard = release().getJSONArray("assets").getJSONObject(0)
        val legacy = release(legacyName = true).getJSONArray("assets").getJSONObject(0)
        for (assets in listOf(JSONArray().put(standard).put(legacy), JSONArray().put(legacy).put(standard))) {
            val spec = AppUpdates.parsePackage(release().put("assets", assets), version)
            assertEquals("devwisp-android-$version.apk", spec.filename)
        }
    }

    @Test fun invalidStandardMetadataCannotBeBypassedWithALegacyAlias() {
        val broken = release().getJSONArray("assets").getJSONObject(0).put("digest", "sha256:bad")
        val legacy = release(legacyName = true).getJSONArray("assets").getJSONObject(0)
        assertThrows(AppUpdateFailure::class.java) {
            AppUpdates.parsePackage(release().put("assets", JSONArray().put(legacy).put(broken)), version)
        }
    }

    @Test fun theApiDownloadUrlIsUsedWithTheSameSizeAndHashAsTheOriginalPackage() {
        val url = "https://sevencn.com/api/projects/download?name=devwisp&version=$version"
        withUpdates({ 200 to manifest(version, url).toString() }) { updates, requests ->
            assertEquals(url, updates.latest("0.171.9-beta.2")!!.downloadUrl)
            assertEquals(1, requests.size)
        }
        withUpdates({ 200 to release().toString() }) { updates, requests ->
            val spec = updates.packageFor(PublishedAppUpdate(version, url))
            assertEquals(url, spec.url)
            assertEquals(checksum, spec.sha256)
            assertEquals(123456L, spec.size)
            assertEquals(1, requests.size)
        }
    }

    @Test fun metadataLookupTriesTheSameBareTagOnlyWhenThePrefixedTagDoesNotExist() {
        withUpdates({ request ->
            if (request.url.encodedPath.endsWith("/v$version")) 404 to "{}"
            else 200 to release().put("tag_name", version).toString()
        }) { updates, requests ->
            assertEquals(version, updates.packageFor(PublishedAppUpdate(version, "")).version)
            assertEquals(listOf("v$version", version), requests.map { it.url.pathSegments.last() })
        }
        withUpdates({ 404 to "{}" }) { updates, requests ->
            val error = assertThrows(AppUpdateFailure::class.java) { updates.packageFor(PublishedAppUpdate(version, "")) }
            assertEquals("安装包已不可用，请重新检查更新", error.messageKey)
            assertEquals(2, requests.size)
        }
    }

    @Test fun packageResolutionNeverSubstitutesAnotherVersionOrADraft() {
        for (body in listOf(release("0.172.0-beta.1"), release().put("draft", true),
            release().put("assets", JSONArray()), release("0.172.0").put("prerelease", true))) {
            assertThrows(AppUpdateFailure::class.java) { AppUpdates.parsePackage(body, version) }
        }
        assertThrows(AppUpdateFailure::class.java) {
            AppUpdates.parsePackage(release("0.172.0").put("prerelease", true), "0.172.0")
        }
    }

    @Test fun aPackageWithoutValidSizeDigestOrOriginalAssetUrlIsRejected() {
        for ((field, value) in listOf("digest" to "", "digest" to "sha256:bad", "size" to 0,
            "state" to "uploading", "name" to "another-app.apk", "browser_download_url" to "https://example.com/download.apk")) {
            val broken = release()
            broken.getJSONArray("assets").getJSONObject(0).put(field, value)
            val error = assertThrows(AppUpdateFailure::class.java) { AppUpdates.parsePackage(broken, version) }
            assertEquals("更新安装包信息不完整，请稍后重试", error.messageKey)
        }
    }

    @Test fun persistedUrlsAcceptHttpsMirrorsAndOldGitHubDownloadsButRejectUnsafeSchemesAndCredentials() {
        for (filename in listOf("devwisp-android-$version.apk", "devwisp-android-$version-debug.apk")) {
            for (url in listOf("https://github.com/wottyup/devwisp/releases/download/v$version/$filename",
                "https://sevencn.com/api/projects/download?name=devwisp", "https://cdn.example.com/$filename?signature=test")) {
                assertTrue(url, isAppUpdateUrl(version, filename, url))
            }
            for (url in listOf("http://sevencn.com/$filename", "file:///$filename", "javascript:alert(1)",
                "https://user:secret@sevencn.com/$filename", "https://sevencn.com/$filename#fragment", "")) {
                assertFalse(url, isAppUpdateUrl(version, filename, url))
            }
            assertFalse(isAppUpdateUrl(version, "../other.apk", "https://sevencn.com/file"))
            assertFalse(isAppUpdateUrl("0.172.0", filename, "https://sevencn.com/file"))
        }
    }

    @Test fun originalPackageUrlsMustStillBelongToTheExactRepositoryAndRelease() {
        for (filename in listOf("devwisp-android-$version.apk", "devwisp-android-$version-debug.apk")) {
            val url = "https://github.com/wottyup/devwisp/releases/download/v$version/$filename"
            assertTrue(isGitHubUpdateUrl(version, filename, url))
            for (wrong in listOf(url.replace("github.com", "github.com.example.com"), url.replace("wottyup/devwisp", "other/devwisp"),
                url.replace("/v$version/", "/v0.171.9-beta.2/"), "$url?token=secret", "$url#fragment")) {
                assertFalse(wrong, isGitHubUpdateUrl(version, filename, wrong))
            }
        }
    }

    @Test fun rateLimitsAndServiceFailuresRemainErrorsRatherThanNoUpdateResults() {
        for (code in listOf(403, 429, 404, 500)) {
            withUpdates({ code to "{}" }) { updates, _ ->
                val error = assertThrows(AppUpdateFailure::class.java) { updates.latest("0.171.9-beta.2") }
                assertEquals(if (code in listOf(403, 429)) "更新请求受限，请稍后重试" else "更新服务暂时不可用，请稍后重试", error.messageKey)
            }
        }
        withUpdates({ 429 to "{}" }) { updates, requests ->
            assertThrows(AppUpdateFailure::class.java) { updates.packageFor(PublishedAppUpdate(version, "")) }
            assertEquals(1, requests.size)
        }
    }

    @Test fun malformedJsonAndDownloadLinksFailClearly() {
        withUpdates({ 200 to "<html>unavailable</html>" }) { updates, _ ->
            assertEquals("更新版本信息无效，请稍后重试", assertThrows(AppUpdateFailure::class.java) {
                updates.latest("0.171.9-beta.2")
            }.messageKey)
        }
        withUpdates({ 200 to release().toString() }) { updates, _ ->
            assertThrows(AppUpdateFailure::class.java) {
                updates.packageFor(PublishedAppUpdate(version, "http://sevencn.com/app.apk"))
            }
        }
    }

    @Test fun versionOrderingRemainsNumericAndKeepsStableAfterBeta() {
        assertTrue(compareAppVersions("0.171.9-beta.12", "0.171.9-beta.2") > 0)
        assertTrue(compareAppVersions("0.171.9", "0.171.9-beta.12") > 0)
        assertTrue(compareAppVersions("0.171.10-beta.1", "0.171.9") > 0)
        assertEquals(0, compareAppVersions("v0.171.9-beta.2", "0.171.9-beta.2"))
        assertNull(parseAppVersion("99999999999999999999.1.0"))
        assertNull(parseAppVersion("0.171.9-beta.99999999999999999"))
    }
}
