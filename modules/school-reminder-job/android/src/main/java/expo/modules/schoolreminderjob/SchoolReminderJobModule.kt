package expo.modules.schoolreminderjob

import android.app.NotificationManager
import android.content.Intent
import android.os.PowerManager
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.ChannelAwareTrigger
import org.json.JSONObject

class SchoolReminderJobModule : Module() {
  private val stopListener: (String) -> Unit = { token -> sendEvent("onStop", mapOf("token" to token)) }

  override fun definition() = ModuleDefinition {
    Name("SchoolReminderJob")
    Events("onStop")

    OnCreate { SchoolReminderJobService.stopListeners.add(stopListener) }
    OnDestroy { SchoolReminderJobService.stopListeners.remove(stopListener) }

    AsyncFunction("schedule") { at: Double ->
      SchoolReminderJobService.schedule(checkNotNull(appContext.reactContext), at)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("hasPending") {
      SchoolReminderJobService.hasPending(checkNotNull(appContext.reactContext))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancel") {
      SchoolReminderJobService.cancel(checkNotNull(appContext.reactContext))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("finish") { token: String, nextAt: Double? ->
      SchoolReminderJobService.finish(token, nextAt)
    }.runOnQueue(Queues.MAIN)

    (AsyncFunction("post") Coroutine { token: String, endAt: Double, rollcallId: String, accountId: Double, course: String, method: String ->
      post(token, endAt, rollcallId, accountId, course, method)
    }).runOnQueue(Queues.MAIN)

    Function("isCurrent") { token: String -> SchoolReminderJobService.isCurrent(token) }

    Function("isBatteryOptimizationExempt") {
      val context = appContext.reactContext ?: return@Function false
      context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true
    }

    AsyncFunction("retainClassReminderDeliveries") { ids: List<Double> ->
      SchoolNotificationsService.retainClassReminderDeliveries(checkNotNull(appContext.reactContext), ids.map { it.toLong() }.toSet())
    }

    AsyncFunction("appendRuntimeLog") { operation: String, result: String, duration: Double?, status: Int?, code: String? ->
      RuntimeLog.append(checkNotNull(appContext.reactContext).filesDir, operation, result, duration?.toLong(), status, code)
    }
    AsyncFunction("readRuntimeLogs") { RuntimeLog.read(checkNotNull(appContext.reactContext).filesDir) }
    AsyncFunction("clearRuntimeLogs") {
      val context = checkNotNull(appContext.reactContext)
      RuntimeLog.clear(context.filesDir, context.cacheDir)
    }
    AsyncFunction("shareRuntimeLogs") {
      val context = checkNotNull(appContext.reactContext)
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", RuntimeLog.export(context.filesDir, context.cacheDir))
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  private suspend fun post(token: String, endAt: Double, rollcallId: String, accountId: Double, course: String, method: String): Boolean {
    if (!endAt.isFinite() || !SchoolReminderJobService.isCurrent(token) || endAt <= System.currentTimeMillis()) return false
    val context = checkNotNull(appContext.reactContext)
    val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
    val content = NotificationContent.Builder()
      .setTitle(course)
      .setText(method)
      .setBody(JSONObject().put("source", "school").put("rollcallId", rollcallId).put("accountId", accountId))
      .setAutoDismiss(false)
      .build()
    val identifier = "school-attendance:${accountId.toLong()}:$rollcallId"
    val request = NotificationRequest(identifier, content, ChannelAwareTrigger("school-attendance"))
    val notification = SchoolNotificationPresentation.build(context, Notification(request), null)
    if (!SchoolReminderJobService.isCurrent(token) || endAt <= System.currentTimeMillis()) return false
    manager.notify(identifier, 0, notification)
    RuntimeLog.append(context.filesDir, "notification", "success")
    return true
  }
}
