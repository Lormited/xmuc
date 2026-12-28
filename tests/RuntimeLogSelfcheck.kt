package expo.modules.schoolreminderjob

import java.io.File
import kotlin.io.path.createTempDirectory

fun main() {
  val directory = createTempDirectory("xmuc-runtime-log-").toFile()
  val cache = File(directory, "cache").apply { mkdir() }
  try {
    RuntimeLog.append(directory, "private-student", "success")
    RuntimeLog.append(directory, "login", "private-password")
    RuntimeLog.append(directory, "login", "failed", 31, 503, "private-cookie")
    RuntimeLog.append(directory, "background-job", "start")
    val first = RuntimeLog.read(directory)
    check(first.lines().filter { it.isNotEmpty() }.size == 2)
    check(first.lineSequence().filter { it.isNotEmpty() }.all { "+08:00" in it })
    check("private-" !in first && "\"durationMs\":31" in first && "\"httpStatus\":503" in first)
    val exported = RuntimeLog.export(directory, cache)
    check(exported.extension == "txt" && exported.readText() == first)
    val legacy = "{\"time\":\"2026-12-02T08:03:32.788Z\",\"operation\":\"refresh\",\"result\":\"failed\"}\n"
    File(directory, "runtime-logs.txt").appendText(legacy)
    check("2026-12-02T16:03:32.788+08:00" in RuntimeLog.read(directory))
    check(RuntimeLog.export(directory, cache).readText() == RuntimeLog.read(directory))
    RuntimeLog.append(directory, "cache-clear", "failed", code = "CLEANUP_FAILED")
    RuntimeLog.append(directory, "background-job-work", "failed", code = "INVALID_HISTORY")
    check("\"code\":\"CLEANUP_FAILED\"" in RuntimeLog.read(directory))
    check("\"operation\":\"background-job-work\",\"result\":\"failed\",\"code\":\"INVALID_HISTORY\"" in RuntimeLog.read(directory))
    val codes = listOf("INVALID_SCHEDULE", "INVALID_SCHEDULE_WEEKS", "INVALID_TERMS", "INVALID_WEEKS", "NO_CURRENT_TERM",
      "LEARNING_RESTORE", "REMINDER_STORAGE", "INVALID_SEMESTER", "INVALID_TERM", "INVALID_HISTORY_QUERY", "INVALID_QR", "QR_ACTIVITY_MISMATCH")
    codes.forEach { RuntimeLog.append(directory, "refresh", "failed", code = it) }
    RuntimeLog.append(directory, "refresh", "failed", code = "INVALID_PRIVATE_DATA")
    val knownFailures = RuntimeLog.read(directory)
    codes.forEach { check("\"code\":\"$it\"" in knownFailures) }
    check("INVALID_PRIVATE_DATA" !in knownFailures)
    RuntimeLog.append(directory, "school-request", "success")
    RuntimeLog.append(directory, "school-request", "failed", 123, 403, "HTTP_ERROR")
    RuntimeLog.append(directory, "school-request", "cancelled", code = "CANCELLED")
    val requestLogs = RuntimeLog.read(directory)
    check("\"operation\":\"school-request\",\"result\":\"success\"" in requestLogs)
    check("\"operation\":\"school-request\",\"result\":\"failed\",\"durationMs\":123,\"httpStatus\":403,\"code\":\"HTTP_ERROR\"" in requestLogs)
    check("\"operation\":\"school-request\",\"result\":\"cancelled\",\"code\":\"CANCELLED\"" in requestLogs)

    RuntimeLog.append(directory, "jw-exam-entry", "failed", 31, 302, "UNTRUSTED_REDIRECT_URL")
    RuntimeLog.append(directory, "jw-timetable", "success")
    RuntimeLog.append(directory, "jw-course-group", "success", code = "GROUP_NOT_PROVIDED")
    RuntimeLog.append(directory, "jw-course-group", "failed", code = "private-group-value")
    val schoolLogs = RuntimeLog.read(directory)
    check("\"operation\":\"jw-exam-entry\",\"result\":\"failed\",\"durationMs\":31,\"httpStatus\":302,\"code\":\"UNTRUSTED_REDIRECT_URL\"" in schoolLogs)
    check("\"operation\":\"jw-timetable\",\"result\":\"success\"" in schoolLogs)
    check("\"operation\":\"jw-course-group\",\"result\":\"success\",\"code\":\"GROUP_NOT_PROVIDED\"" in schoolLogs)
    check("private-group-value" !in schoolLogs)

    RuntimeLog.append(directory, "attendance-code", "success", 12, 200)
    RuntimeLog.append(directory, "attendance-code", "failed", 34, 503)
    RuntimeLog.append(directory, "attendance-code", "failed", 56, code = "private-network-details")
    val attendanceLogs = RuntimeLog.read(directory)
    val attendanceEvents = attendanceLogs.lineSequence()
      .filter { "\"operation\":\"attendance-code\"" in it }
      .map { it.substringAfter("\",") }.toList()
    check(attendanceEvents == listOf(
      "\"operation\":\"attendance-code\",\"result\":\"success\",\"durationMs\":12,\"httpStatus\":200}",
      "\"operation\":\"attendance-code\",\"result\":\"failed\",\"durationMs\":34,\"httpStatus\":503}",
      "\"operation\":\"attendance-code\",\"result\":\"failed\",\"durationMs\":56}",
    )) { "Unexpected attendance-code events: $attendanceEvents" }
    check(RuntimeLog.export(directory, cache).readText() == attendanceLogs)

    RuntimeLog.append(directory, "school-request", "success", 1, 200)
    val currentLine = RuntimeLog.read(directory).trimEnd().lineSequence().last() + "\n"
    val saved = File(directory, "runtime-logs.txt")
    saved.appendText(currentLine.repeat((5 * 1024 * 1024 - saved.length().toInt()) / currentLine.length))
    RuntimeLog.append(directory, "school-request", "success", 59999, 200)
    val rolled = RuntimeLog.read(directory)
    check(rolled.toByteArray().size <= 5 * 1024 * 1024)
    check("\"operation\":\"login\"" !in rolled)
    check("\"durationMs\":59999" in rolled)
    check(rolled.lineSequence().filter { it.isNotEmpty() }.all { it.startsWith("{\"time\":") && it.endsWith("}") })
    val nextExport = RuntimeLog.export(directory, cache)
    check(nextExport != exported && !exported.exists() && nextExport.readText() == rolled)
    RuntimeLog.clear(directory, cache)
    check(RuntimeLog.read(directory).isEmpty() && !nextExport.exists())
    check(RuntimeLog.export(directory, cache).length() == 0L)
    RuntimeLog.append(directory, "cache-read", "success")
    check(RuntimeLog.read(directory).contains("\"operation\":\"cache-read\""))
    println("Runtime log storage checks passed: allowlist, rollover, reread, TXT export, clear and append.")
  } finally { directory.deleteRecursively() }
}
