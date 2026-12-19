package expo.modules.schoolreminderjob

import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal object RuntimeLog {
  private const val CAPACITY = 5 * 1024 * 1024
  private val operations = setOf("login", "login-browser", "renewal", "account-switch", "refresh", "refresh-history", "cache-read", "cache-write", "cache-clear", "attendance", "attendance-code", "background-job", "background-job-work", "notification", "school-request",
    "jw-timetable-entry", "jw-exam-entry", "jw-timetable-entry-request", "jw-exam-entry-request", "jw-terms-request", "jw-week-request", "jw-timetable-request", "jw-class-request", "jw-exam-request", "jw-timetable", "jw-exams", "jw-exams-save", "jw-course-group")
  private val results = setOf("start", "success", "failed", "cancelled", "ended", "skipped", "stop")
  private val codes = setOf("AUTH_REQUIRED", "INVALID_CREDENTIALS", "HTTP_ERROR", "NETWORK", "TIMEOUT", "INVALID_RESPONSE", "AUTH_FAILED", "UNTRUSTED_LINK", "COOKIE_STORAGE", "CACHE_STORAGE", "INVALID_CACHE", "CANCELLED", "CLEANUP_FAILED", "INVALID_ROLLCALLS", "INVALID_TODOS", "INVALID_COURSES", "INVALID_HISTORY", "INVALID_LNT_TERM", "INVALID_ATTENDANCE", "UNEXPECTED",
    "INVALID_SCHEDULE", "INVALID_SCHEDULE_WEEKS", "INVALID_TERMS", "INVALID_WEEKS", "NO_CURRENT_TERM", "LEARNING_RESTORE", "REMINDER_STORAGE",
    "INVALID_SEMESTER", "INVALID_TERM", "INVALID_HISTORY_QUERY", "INVALID_QR", "QR_ACTIVITY_MISMATCH", "INVALID_SETTINGS",
    "UNTRUSTED_LANDING", "UNTRUSTED_REDIRECT_URL", "UNTRUSTED_REDIRECT_TARGET", "UNTRUSTED_SERVICE", "GROUP_FOUND", "GROUP_NOT_PROVIDED", "INVALID_GROUP_FIELD", "EMPTY_TIMETABLE", "EMPTY_EXAMS", "INVALID_EXAM_TERM", "INVALID_EXAMS", "EXAM_ACCESS_DENIED")
  private val clock = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("Asia/Shanghai") }
  private val utcClock = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSX", Locale.ROOT)
  private val utcTimestamp = Regex("\"time\":\"(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z)\"")
  private fun file(directory: File) = File(directory, "runtime-logs.txt")
  private fun exports(cache: File) = File(cache, "runtime-log-export")

  @Synchronized
  fun append(directory: File, operation: String, result: String, durationMs: Long? = null, httpStatus: Int? = null, code: String? = null) {
    if (operation !in operations || result !in results) return
    runCatching {
      val line = buildString {
        append("{\"time\":\"${clock.format(Date())}\",\"operation\":\"$operation\",\"result\":\"$result\"")
        if (durationMs != null && durationMs >= 0) append(",\"durationMs\":$durationMs")
        if (httpStatus != null && httpStatus in 100..599) append(",\"httpStatus\":$httpStatus")
        if (code != null && code in codes) append(",\"code\":\"$code\"")
        append("}\n")
      }
      val entry = line.toByteArray(Charsets.UTF_8)
      val saved = file(directory)
      if (saved.length() + entry.size > CAPACITY) {
        val bytes = saved.readBytes()
        var offset = (bytes.size - CAPACITY + entry.size + 256 * 1024).coerceIn(0, bytes.size)
        while (offset < bytes.size && bytes[offset++] != '\n'.code.toByte()) Unit
        saved.outputStream().use { output -> output.write(bytes, offset, bytes.size - offset); output.write(entry) }
      } else {
        saved.appendBytes(entry)
      }
    }
  }

  @Synchronized
  fun read(directory: File): String = file(directory).let { saved ->
    if (!saved.exists()) "" else utcTimestamp.replace(saved.readText()) { match ->
      val date = runCatching { utcClock.parse(match.groupValues[1]) }.getOrNull()
      if (date == null) match.value else "\"time\":\"${clock.format(date)}\""
    }
  }

  @Synchronized
  fun clear(directory: File, cache: File) {
    val saved = listOf(file(directory)) + exports(cache).listFiles().orEmpty()
    saved.forEach { if (it.exists()) check(it.delete()) }
  }

  @Synchronized
  fun export(directory: File, cache: File): File {
    val target = exports(cache)
    if (!target.exists()) check(target.mkdirs())
    target.listFiles().orEmpty().forEach { check(it.delete()) }
    return File.createTempFile("runtime-logs-", ".txt", target).apply {
      writeText(read(directory))
    }
  }
}
