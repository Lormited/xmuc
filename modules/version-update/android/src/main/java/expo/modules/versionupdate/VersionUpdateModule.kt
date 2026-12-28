package expo.modules.versionupdate

import android.app.Activity
import android.app.DownloadManager
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.pm.PackageInfoCompat
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.LifecycleState
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VersionUpdateModule : Module() {
  private val context: Context get() = checkNotNull(appContext.reactContext).applicationContext
  private val manager: DownloadManager get() = checkNotNull(context.getSystemService(DownloadManager::class.java))
  private val releaseUrl = Regex("https://github\\.com/Lormited/xmuc/releases/download/v((?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]{0,2})\\.(?:0|[1-9][0-9]{0,2}))/xmuc-v\\1-android\\.apk")
  private val legacyReleasePrefix = Regex("^https://github\\.com/Lormited/xmu-commute/releases/download/")
  private val apkMime = "application/vnd.android.package-archive"
  private var receiverContext: Context? = null

  private data class Download(val id: Long, val version: String, val status: String, val progress: Int) {
    fun toMap(): Map<String, Any> = mapOf("version" to version, "status" to status, "progress" to progress)
  }

  private val completion = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
      val activity = appContext.currentActivity ?: return
      val foreground = (appContext.reactContext as? ReactContext)?.lifecycleState == LifecycleState.RESUMED
      if (!foreground || activity.isFinishing || activity.isDestroyed ||
        context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true ||
        context.getSystemService(PowerManager::class.java)?.isInteractive == false) return
      runCatching {
        val task = current() ?: return
        if (task.id == intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1) && task.status == "downloaded") {
          install(activity, task)
        }
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("VersionUpdate")
    OnCreate {
      ContextCompat.registerReceiver(context, completion, IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
        "android.permission.SEND_DOWNLOAD_COMPLETED_INTENTS", null, ContextCompat.RECEIVER_EXPORTED)
      receiverContext = context
    }
    OnDestroy {
      receiverContext?.unregisterReceiver(completion)
      receiverContext = null
    }

    AsyncFunction("currentDownload") { current()?.toMap() }
    AsyncFunction("download") { url: String -> start(url).toMap() }
    AsyncFunction("install") {
      val task = checkNotNull(current()) { "Download unavailable" }
      check(task.status == "downloaded")
      install(checkNotNull(appContext.currentActivity), task)
    }.runOnQueue(Queues.MAIN)
  }

  private fun releaseVersion(url: String): String? = releaseUrl.matchEntire(url)?.groupValues?.get(1)

  private fun versionCode(version: String): Long {
    val parts = version.split('.')
    val major = parts[0].toLongOrNull() ?: return 0
    if (major > 2100) return 0
    return major * 1_000_000 + parts[1].toLong() * 1_000 + parts[2].toLong()
  }

  private fun installedCode(): Long = PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0))

  @Synchronized
  private fun current(installed: Long = installedCode()): Download? {
    val obsolete = mutableListOf<Long>()
    var download: Download? = null
    manager.query(DownloadManager.Query())?.use { rows ->
      while (rows.moveToNext()) {
        val url = rows.getString(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_URI))
        val version = releaseVersion(url.replaceFirst(legacyReleasePrefix, "https://github.com/Lormited/xmuc/releases/download/")) ?: continue
        val code = versionCode(version)
        if (code !in 1..2_100_000_000L) continue
        val id = rows.getLong(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_ID))
        if (code <= installed) {
          obsolete.add(id)
          continue
        }
        if (download != null) continue
        val status = when (rows.getInt(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))) {
          DownloadManager.STATUS_SUCCESSFUL -> if (runCatching { manager.openDownloadedFile(id).close() }.isSuccess) "downloaded" else "failed"
          DownloadManager.STATUS_FAILED -> "failed"
          else -> "downloading"
        }
        val received = rows.getLong(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
        val total = rows.getLong(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
        val progress = if (status == "downloaded") 100 else if (total > 0) (received * 100.0 / total).toInt().coerceIn(0, 99) else 0
        download = Download(id, version, status, progress)
      }
    }
    if (obsolete.isNotEmpty()) manager.remove(*obsolete.toLongArray())
    return download
  }

  @Synchronized
  private fun start(url: String): Download {
    val version = requireNotNull(releaseVersion(url))
    val installed = installedCode()
    require(versionCode(version) in (installed + 1)..2_100_000_000L)
    val existing = current(installed)
    if (existing != null && existing.status != "failed") return existing
    if (existing != null) manager.remove(existing.id)
    val request = DownloadManager.Request(Uri.parse(url))
      .setTitle("厦课 $version")
      .setMimeType(apkMime)
      .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, "xmuc-v$version-android.apk")
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
    val id = manager.enqueue(request)
    return current(installed) ?: Download(id, version, "downloading", 0)
  }

  private fun install(activity: Activity, task: Download) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
      activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
      return
    }
    val uri = checkNotNull(manager.getUriForDownloadedFile(task.id))
    activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, apkMime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
  }
}
