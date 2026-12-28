package expo.modules.schoolreminderjob

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationAction
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.presentation.builders.ExpoNotificationBuilder
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationCategoriesStore
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationsStore
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class SchoolNotificationsService : NotificationsService() {
  companion object {
    private val notificationLock = Any()

    fun retainClassReminderDeliveries(context: Context, owners: Set<Long>) = synchronized(notificationLock) {
      SchoolNotificationPresentation.retainClassReminderDeliveries(context, owners)
    }
  }

  override fun handleIntent(context: Context, intent: Intent) = synchronized(notificationLock) {
    when (intent.action) {
      SchoolNotificationPresentation.UPDATE_ACTION -> SchoolNotificationPresentation.update(context, intent)
      SchoolNotificationPresentation.DISMISS_ACTION -> intent.data?.lastPathSegment?.let {
        SchoolNotificationPresentation.dismissClassNotification(context, it)
      }
      else -> super.handleIntent(context, intent)
    }
    Unit
  }

  override fun onScheduleNotification(context: Context, intent: Intent) {
    val request = intent.getParcelableExtra<NotificationRequest>(NotificationsService.NOTIFICATION_REQUEST_KEY)
    if (request != null && request.identifier.startsWith("test-reminder:")) {
      // Deliver manual verification immediately, independent of exact alarm access.
      postReminder(context, request, System.currentTimeMillis(), scheduled = false)
      return
    }
    if (request != null && isSchoolReminder(request.identifier)) {
      if (SchoolNotificationPresentation.hasDeliveredClass(context, request.identifier)) return
      val at = request.content.body?.optLong("at") ?: 0L
      val now = System.currentTimeMillis()
      val pending = getSchedulingDelegate(context).getScheduledNotification(request.identifier)
      if (at > 0L && pending?.content?.body?.optLong("at") == at) {
        // Preserve the existing alarm when only its stored notification content changes.
        if (at <= now) postReminder(context, request, now)
        else SharedPreferencesNotificationsStore(context).saveNotificationRequest(request)
        return
      }
      if (at > 0L && at <= now) return
    }
    super.onScheduleNotification(context, intent)
  }

  override fun onNotificationTriggered(context: Context, intent: Intent) {
    val tag = intent.getStringExtra(NotificationsService.IDENTIFIER_KEY)
    if (tag == null || !isSchoolReminder(tag)) {
      super.onNotificationTriggered(context, intent)
      return
    }
    // Both school date triggers are one-shot. Complete delivery inside the same lock as
    // Expo's schedule removal and dismissal, without a second asynchronous receive broadcast.
    val scheduler = getSchedulingDelegate(context)
    val request = scheduler.getScheduledNotification(tag) ?: return
    val now = System.currentTimeMillis()
    if ((request.content.body?.optLong("at") ?: 0L) > now) return
    postReminder(context, request, now)
  }

  private fun isSchoolReminder(tag: String) = tag.startsWith("school-exam:") || tag.startsWith("school-class:")

  private fun postReminder(context: Context, request: NotificationRequest, now: Long, scheduled: Boolean = true) {
    val tag = request.identifier
    val data = request.content.body
    val scheduler = if (scheduled) getSchedulingDelegate(context) else null
    val classReminder = SchoolNotificationPresentation.isClassReminder(tag)
    // Existing exam alarms encode their selected offset in the identifier.
    val startAt = data?.optLong("startAt")?.takeIf { it > 0 } ?: if (classReminder) 0L else
      (data?.optLong("at") ?: 0L) + (tag.substringAfterLast(':').toLongOrNull() ?: 0L) * 60_000L
    val started = SystemClock.elapsedRealtime()
    try {
      if (startAt <= now || (classReminder && SchoolNotificationPresentation.hasDeliveredClass(context, tag))) {
        scheduler?.removeScheduledNotifications(listOf(tag))
        return
      }
      val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
      // Offset identifiers belong to alarms; one visible notification belongs to the exam.
      val examKey = if (scheduled && tag.startsWith("school-exam:")) tag.substringBeforeLast(':') else null
      val displayTag = examKey?.replaceFirst("school-exam:", "school-exam:display:") ?: tag
      val displayedRequest = if (displayTag == tag) request else NotificationRequest(displayTag, request.content, request.trigger)
      val notification = runBlocking {
        SchoolNotificationPresentation.build(context, Notification(displayedRequest), NotificationBehaviorRecord.ALLOW_ALL, startAt)
      }
      manager.notify(displayTag, 0, notification)
      val recorded = !classReminder || SchoolNotificationPresentation.recordDeliveredClass(context, tag, startAt)
      if (scheduler != null) {
        val obsolete = if (examKey == null) emptyList() else scheduler.getAllScheduledNotifications().filter {
          it.identifier.substringBeforeLast(':') == examKey &&
            (it.content.body?.optLong("at") ?: 0L) < (data?.optLong("at") ?: 0L)
        }.map { it.identifier }
        scheduler.removeScheduledNotifications(obsolete + tag)
      }
      if (examKey != null) {
        // Clear notifications already displayed by older app versions under offset tags.
        for (active in manager.activeNotifications) {
          val previous = active.tag ?: continue
          if (previous.substringBeforeLast(':') == examKey && previous.substringAfterLast(':').toLongOrNull() != null) {
            manager.cancel(previous, active.id)
          }
        }
      }
      RuntimeLog.append(context.filesDir, "notification", if (recorded) "success" else "failed",
        SystemClock.elapsedRealtime() - started, code = if (recorded) null else "REMINDER_STORAGE")
    } catch (error: Exception) {
      RuntimeLog.append(context.filesDir, "notification", "failed", SystemClock.elapsedRealtime() - started)
      throw error
    }
  }

  override fun onDismissNotifications(context: Context, intent: Intent) {
    super.onDismissNotifications(context, intent)
    intent.getStringArrayExtra(NotificationsService.IDENTIFIERS_KEY)?.forEach { SchoolNotificationPresentation.cancelUpdate(context, it) }
  }

  override fun onDismissAllNotifications(context: Context, intent: Intent) {
    val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
    val tags = manager.activeNotifications.mapNotNull { it.tag }
    super.onDismissAllNotifications(context, intent)
    tags.forEach { SchoolNotificationPresentation.cancelUpdate(context, it) }
  }
}

internal object SchoolNotificationPresentation {
  const val UPDATE_ACTION = "expo.modules.schoolreminderjob.UPDATE_CLASS_NOTIFICATION"
  const val DISMISS_ACTION = "expo.modules.schoolreminderjob.DISMISS_CLASS_NOTIFICATION"
  private const val UPDATE_INTERVAL = 60_000L
  private const val NOTIFICATION_ID = 0

  private fun deliveredClasses(context: Context) =
    context.getSharedPreferences("delivered-class-reminders", Context.MODE_PRIVATE)

  fun isClassReminder(tag: String) = tag.startsWith("school-class:") || tag.startsWith("test-reminder:class:")

  fun hasDeliveredClass(context: Context, tag: String) =
    isClassReminder(tag) && kotlin.math.abs(deliveredClasses(context).getLong(tag, 0L)) > System.currentTimeMillis()

  // A positive start time marks a delivered class still eligible for updates.
  // A negative start time retains the delivery fact after dismissal until that class starts.
  fun recordDeliveredClass(context: Context, tag: String, startAt: Long): Boolean {
    val preferences = deliveredClasses(context)
    val editor = preferences.edit()
    val now = System.currentTimeMillis()
    for ((identifier, expiresAt) in preferences.all) {
      if (expiresAt is Long && kotlin.math.abs(expiresAt) <= now) editor.remove(identifier)
    }
    return editor.putLong(tag, startAt).commit()
  }

  fun retainClassReminderDeliveries(context: Context, owners: Set<Long>) {
    val preferences = deliveredClasses(context)
    val now = System.currentTimeMillis()
    val obsolete = preferences.all.filter { (tag, value) ->
      if (value !is Long || kotlin.math.abs(value) <= now) true
      else if (tag.startsWith("test-reminder:class:")) false
      else {
        val owner = runCatching { JSONArray(tag.removePrefix("school-class:")).getLong(0) }.getOrNull()
        owner == null || owner !in owners
      }
    }.keys
    if (obsolete.isEmpty()) return
    val editor = preferences.edit()
    for (tag in obsolete) {
      dismissClassNotification(context, tag)
      editor.remove(tag)
    }
    check(editor.commit()) { "CLEANUP_FAILED" }
  }

  suspend fun build(
    context: Context,
    notification: Notification,
    behavior: NotificationBehaviorRecord?,
    startAt: Long = notification.notificationRequest.content.body?.optLong("startAt") ?: 0L
  ): android.app.Notification {
    val original = ExpoNotificationBuilder(context, notification, SharedPreferencesNotificationCategoriesStore(context)).apply {
      setAllowedBehavior(behavior)
    }.build()
    val request = notification.notificationRequest
    val content = request.content
    val data = content.body ?: return original
    val source = data.optString("source")
    val (title, body, capsule) = when (source) {
      "school" -> {
        val method = content.text.orEmpty()
        Triple("正在签到：${content.title.orEmpty()}", method, "正在$method")
      }
      "school-exam" -> {
        // Older persisted requests contain the date, time range and room in their text.
        val text = content.text.orEmpty()
        val room = data.optString("room", text.substringAfter(" · ", "")).ifBlank { "地点待定" }
        val time = data.optString("time", text.substringBefore(" · ").substringAfter(' ')).replace('—', '-')
        val offset = (startAt - data.optLong("at")) / 60_000L
        val lead = when (offset) {
          1440L -> "1天"
          60L -> "1小时"
          else -> "${offset}分钟"
        }
        Triple("考试：${content.title.orEmpty()} $room", "${schoolTime(startAt, "M月d日")} $time", "${lead}后考试")
      }
      "school-class" -> {
        val room = data.optString("room").ifBlank { "地点待定" }
        Triple("下一节：${content.title.orEmpty()}", "$room ${schoolTime(startAt, "H:mm")}", room)
      }
      else -> return original
    }
    if (Build.VERSION.SDK_INT >= 26) {
      val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
      val channel = manager.getNotificationChannel(original.channelId)
      // Android permits lowering existing channels whose settings have not been changed by the user.
      if (channel != null && channel.importance > NotificationManager.IMPORTANCE_DEFAULT) {
        channel.importance = NotificationManager.IMPORTANCE_DEFAULT
        manager.createNotificationChannel(channel)
      }
    }
    val builder = NotificationCompat.Builder(context, original)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setContentTitle(title)
      .setContentText(body)
      .setSubText(null)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setShortCriticalText(capsule)
      .setRequestPromotedOngoing(true)
      // Older Android versions forbid swiping ongoing notifications.
      .setOngoing(Build.VERSION.SDK_INT >= 34)
      .setColorized(false)
      .setOnlyAlertOnce(source == "school-class")
    val now = System.currentTimeMillis()
    if (source != "school-class" && startAt > 0) builder.setTimeoutAfter((startAt - now).coerceAtLeast(1L))

    when (source) {
      "school" -> {
        val action = NotificationAction("school-attendance-open", "去签到", true)
        builder.addAction(original.icon, action.title, NotificationsService.createNotificationResponseIntent(context, notification, action))
      }
      "school-class" -> {
        val at = data.optLong("at")
        if (startAt > at && at > 0) {
          applyProgress(builder, at, startAt, now)
          builder.setDeleteIntent(classIntent(context, request.identifier, DISMISS_ACTION, PendingIntent.FLAG_UPDATE_CURRENT))
          if (now < startAt) scheduleUpdate(context, request.identifier, startAt, now)
        }
      }
    }
    return builder.build()
  }

  private fun schoolTime(at: Long, pattern: String) = SimpleDateFormat(pattern, Locale.CHINA).apply {
    timeZone = TimeZone.getTimeZone("GMT+08:00")
  }.format(Date(at))

  private fun applyProgress(builder: NotificationCompat.Builder, at: Long, startAt: Long, now: Long) {
    val progress = ((now - at).coerceIn(0L, startAt - at) * 100 / (startAt - at)).toInt()
    builder.setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setProgress(100, progress, false)
      .setStyle(NotificationCompat.ProgressStyle().setStyledByProgress(true).setProgress(progress))
      .setTimeoutAfter((startAt - now).coerceAtLeast(1L))
  }

  private fun scheduleUpdate(context: Context, tag: String, startAt: Long, now: Long) {
    val pending = checkNotNull(classIntent(context, tag, UPDATE_ACTION, PendingIntent.FLAG_UPDATE_CURRENT))
    val alarm = checkNotNull(context.getSystemService(AlarmManager::class.java))
    val next = minOf(now + UPDATE_INTERVAL, startAt)
    if (Build.VERSION.SDK_INT < 31 || alarm.canScheduleExactAlarms()) {
      try {
        alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
        return
      } catch (_: SecurityException) { /* Exact alarm access may have just been revoked. */ }
    }
    alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
  }

  private fun classIntent(context: Context, tag: String, action: String, flags: Int): PendingIntent? {
    val intent = Intent(context, SchoolNotificationsService::class.java)
      .setAction(action)
      .setData(Uri.parse("xmuc-notification://class").buildUpon().appendPath(tag).build())
    return PendingIntent.getBroadcast(context, 0, intent, flags or PendingIntent.FLAG_IMMUTABLE)
  }

  fun cancelUpdate(context: Context, tag: String) {
    if (!isClassReminder(tag)) return
    val preferences = deliveredClasses(context)
    val startAt = preferences.getLong(tag, 0L)
    if (startAt > 0 && !preferences.edit().putLong(tag, -startAt).commit()) {
      RuntimeLog.append(context.filesDir, "notification", "failed")
    }
    val pending = classIntent(context, tag, UPDATE_ACTION, PendingIntent.FLAG_NO_CREATE) ?: return
    checkNotNull(context.getSystemService(AlarmManager::class.java)).cancel(pending)
    pending.cancel()
  }

  fun dismissClassNotification(context: Context, tag: String) {
    if (!isClassReminder(tag)) return
    checkNotNull(context.getSystemService(NotificationManager::class.java)).cancel(tag, NOTIFICATION_ID)
    cancelUpdate(context, tag)
  }

  fun update(context: Context, intent: Intent) {
    val tag = intent.data?.lastPathSegment ?: return
    // Dismissal invalidates the delivery record before any late update can repost.
    if (deliveredClasses(context).getLong(tag, 0L) <= 0) return
    val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
    val active = manager.activeNotifications.firstOrNull { it.tag == tag && it.id == NOTIFICATION_ID }
    if (active == null) {
      cancelUpdate(context, tag)
      return
    }
    val original = active.notification
    val data = JSONObject(original.extras.getString(ExpoNotificationBuilder.EXTRAS_BODY_KEY) ?: return)
    val at = data.optLong("at")
    val startAt = data.optLong("startAt")
    if (at <= 0 || startAt <= at || data.optString("source") != "school-class") return
    val now = System.currentTimeMillis()
    if (now >= startAt) {
      dismissClassNotification(context, tag)
      return
    }
    val builder = NotificationCompat.Builder(context, original)
      .setOnlyAlertOnce(true)
      .setShortCriticalText(data.optString("room").ifBlank { "地点待定" })
      .setRequestPromotedOngoing(true)
    applyProgress(builder, at, startAt, now)
    manager.notify(tag, NOTIFICATION_ID, builder.build())
    scheduleUpdate(context, tag, startAt, now)
  }
}
