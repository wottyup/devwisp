package com.sevencnup.devwisp

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

internal enum class ChatDownloadPhase { CONNECTING, DOWNLOADING, COMPLETE, FAILED, CANCELED }
internal data class ChatDownloadRecord(
    val id: Long, val name: String, val mime: String, val phase: ChatDownloadPhase,
    val bytes: Long = 0, val total: Long = -1, val uri: String? = null, val error: String? = null,
    val legacyManagerId: Long? = null,
) {
    val active get() = phase == ChatDownloadPhase.CONNECTING || phase == ChatDownloadPhase.DOWNLOADING
}

/** Owns transfers independently of Activity lifetimes. Persisted history never contains tickets or tokens. */
internal class ChatFileDownloads private constructor(private val context: Context) {
    private class Job(@Volatile var record: ChatDownloadRecord, val sourceKey: String? = null,
                      val transfer: ChatFileTransfer = ChatFileTransfer())
    private val prefs = context.getSharedPreferences("chat_file_downloads", Context.MODE_PRIVATE)
    private val executor = Executors.newFixedThreadPool(2)
    private val jobs = linkedMapOf<Long, Job>()
    private val sequence = AtomicLong(System.currentTimeMillis())

    init {
        val interrupted = mutableListOf<Job>()
        val saved = runCatching { JSONArray(prefs.getString("history", "[]")) }.getOrDefault(JSONArray())
        for (index in 0 until saved.length()) runCatching {
            val value = saved.getJSONObject(index)
            val record = ChatDownloadRecord(value.getLong("id"), value.getString("name"), value.getString("mime"),
                ChatDownloadPhase.valueOf(value.getString("phase")), value.optLong("bytes"), value.optLong("total", -1),
                value.optString("uri").takeIf { it.isNotBlank() && it != "null" },
                error = value.optString("error").takeIf { it.isNotBlank() && it != "null" },
                legacyManagerId = value.optLong("legacyManagerId", -1).takeIf { it > 0 })
            if (record.phase != ChatDownloadPhase.COMPLETE) {
                val job = Job(record.copy(phase = if (record.active) ChatDownloadPhase.FAILED else record.phase,
                    error = if (record.active) "下载已中断，请点击原文件重试" else record.error))
                jobs[record.id] = job
                if (record.uri != null) interrupted += job
            } else jobs[record.id] = Job(record)
        }
        persist()
        interrupted.forEach { job -> executor.execute { cleanPartial(job, Uri.parse(job.record.uri)) } }
    }

    @Synchronized fun records(): List<ChatDownloadRecord> = jobs.values.map { it.record }.reversed()

    @Synchronized fun findActive(sourceKey: String): Long? =
        jobs.values.firstOrNull { it.sourceKey == sourceKey && it.record.active }?.record?.id

    @Synchronized fun start(sourceKey: String, name: String, mime: String, prepareUrl: () -> String): Long {
        require(name.isNotBlank() && name != "." && name != ".." && !name.contains('/') && !name.contains('\\'))
        findActive(sourceKey)?.let { return it }
        val id = -sequence.incrementAndGet()
        val job = Job(ChatDownloadRecord(id, name, mime, ChatDownloadPhase.CONNECTING), sourceKey)
        jobs[id] = job
        persist()
        executor.execute { transfer(job, prepareUrl) }
        return id
    }

    private fun transfer(job: Job, prepareUrl: () -> String) {
        var uri: Uri? = null
        var legacyFile: File? = null
        var stage = "prepare"
        try {
            if (job.record.phase == ChatDownloadPhase.CANCELED) throw IOException("Canceled")
            // Obtain the single-use ticket after the job leaves the queue, not while it is waiting.
            val bytes = job.transfer.download({
                stage = "prepare"
                prepareUrl().also { stage = "transfer" }
            }, { total ->
                stage = "create"
                val output: OutputStream
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, job.record.name)
                        put(MediaStore.Downloads.MIME_TYPE, job.record.mime)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        put(MediaStore.Downloads.IS_PENDING, 1)
                    }
                    uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: throw IOException("Could not create download")
                    synchronized(this) {
                        if (job.record.phase == ChatDownloadPhase.CANCELED) throw IOException("Canceled")
                        job.record = job.record.copy(uri = uri.toString(), total = total)
                        persist()
                    }
                    output = context.contentResolver.openOutputStream(uri!!, "w") ?: throw IOException("Could not open download")
                } else {
                    val directory = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    directory.mkdirs()
                    var file = File(directory, job.record.name)
                    var suffix = 1
                    while (!file.createNewFile()) {
                        val stem = job.record.name.substringBeforeLast('.', job.record.name)
                        val extension = job.record.name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
                        file = File(directory, "$stem (${suffix++})$extension")
                    }
                    legacyFile = file
                    // Keep the interrupted file location private and recoverable until registration.
                    synchronized(this) {
                        if (job.record.phase == ChatDownloadPhase.CANCELED) throw IOException("Canceled")
                        job.record = job.record.copy(uri = Uri.fromFile(file).toString(), total = total)
                        persist()
                    }
                    output = FileOutputStream(file)
                }
                stage = "transfer"
                ChatDownloadOutput(output)
            }) { bytes, total ->
                synchronized(this) {
                    if (job.record.phase != ChatDownloadPhase.CANCELED)
                        job.record = job.record.copy(phase = ChatDownloadPhase.DOWNLOADING, bytes = bytes, total = total)
                }
            }
            if (job.record.phase == ChatDownloadPhase.CANCELED) throw IOException("Canceled")
            stage = "publish"
            var legacyId: Long? = null
            // MediaStore may block; never hold the UI's record lock while calling a provider.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                if (context.contentResolver.update(uri!!, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null) != 1)
                    throw IOException("Could not publish download")
            } else {
                val manager = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                @Suppress("DEPRECATION")
                val completed = manager.addCompletedDownload(job.record.name, "Chat file download", false,
                    job.record.mime, legacyFile!!.absolutePath, bytes, false)
                legacyId = completed
                uri = manager.getUriForDownloadedFile(completed) ?: throw IOException("Could not register download")
            }
            synchronized(this) {
                if (job.record.phase == ChatDownloadPhase.CANCELED) throw IOException("Canceled")
                job.record = job.record.copy(phase = ChatDownloadPhase.COMPLETE, bytes = bytes, total = bytes,
                    uri = uri.toString(), legacyManagerId = legacyId)
                persist()
            }
        } catch (error: Exception) {
            // Do not log URLs, tickets, credentials, filenames or response bodies.
            Log.w("ChatFileDownloads", "stage=$stage bytes=${job.record.bytes} total=${job.record.total} " +
                "error=${error.javaClass.simpleName} cause=${error.cause?.javaClass?.simpleName}")
            synchronized(this) {
                job.record = job.record.copy(phase = if (job.record.phase == ChatDownloadPhase.CANCELED)
                    ChatDownloadPhase.CANCELED else ChatDownloadPhase.FAILED,
                    error = (error as? ChatDownloadFailure)?.messageKey ?: when (stage) {
                        "create", "publish" -> "文件保存失败，请检查存储空间和权限后重试"
                        "prepare" -> "无法准备下载，请检查电脑连接后点击原文件重试"
                        else -> "下载连接中断，请点击原文件重试"
                    })
                persist()
            }
            // Publish the failure before slow provider cleanup, retaining its URI for crash recovery.
            cleanPartial(job, uri ?: legacyFile?.let(Uri::fromFile))
        }
    }

    @Synchronized fun cancel(id: Long) {
        val job = jobs[id]?.takeIf { it.record.active } ?: return
        job.record = job.record.copy(phase = ChatDownloadPhase.CANCELED)
        job.transfer.cancel()
        persist()
    }

    fun delete(id: Long) {
        val job = synchronized(this) {
            jobs[id]?.also { check(!it.record.active) }
        } ?: return
        job.record.uri?.let { removeOutput(Uri.parse(it)) }
        synchronized(this) {
            jobs.remove(id)
            persist()
        }
    }

    private fun cleanPartial(job: Job, uri: Uri?) {
        if (uri != null && runCatching { removeOutput(uri) }.isFailure) return
        synchronized(this) {
            if (jobs[job.record.id] === job) {
                job.record = job.record.copy(uri = null)
                persist()
            }
        }
    }

    @Synchronized private fun persist() {
        val values = JSONArray()
        jobs.values.forEach { job ->
            val record = job.record
            values.put(JSONObject().put("id", record.id).put("name", record.name).put("mime", record.mime)
                .put("phase", record.phase.name).put("bytes", record.bytes).put("total", record.total)
                .put("uri", record.uri).put("error", record.error).put("legacyManagerId", record.legacyManagerId))
        }
        prefs.edit().putString("history", values.toString()).apply()
    }

    private fun removeOutput(uri: Uri) {
        if (uri.scheme == "file") {
            val file = File(uri.path ?: return).canonicalFile
            val directory = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).canonicalFile
            if (file.parentFile == directory && file.exists() && !file.delete()) throw IOException("Could not delete partial download")
        } else context.contentResolver.delete(uri, null, null)
    }

    companion object {
        @Volatile private var instance: ChatFileDownloads? = null
        fun get(context: Context): ChatFileDownloads = instance ?: synchronized(this) {
            instance ?: ChatFileDownloads(context.applicationContext).also { instance = it }
        }
    }
}
