package com.tray.controldeck.protocol

/**
 * Pure rules of the v1.6.0 OTA web bundle (no Android or JSON types), so the same decisions can be unit-tested on the
 * JVM and mirrored exactly by the desktop `BundleManager`.
 *
 * A bundle is a ZIP with `bundle.json` at the root: every other file is listed there with its SHA-256 and size, and
 * `minNativeVersion` says which APK can run it. The APK only ever swaps a *pointer file*; a bundle directory is never
 * modified in place, so a failed download or extraction leaves the running version untouched.
 */
object BundleRules {
    const val MANIFEST_NAME = "bundle.json"
    const val POINTER_NAME = "current.json"
    const val MAX_BUNDLE_BYTES = 64L * 1024 * 1024
    const val MAX_SINGLE_FILE = 24L * 1024 * 1024
    const val MAX_FILES = 4_000
    const val SWIPE_MIN_PX = 28
    const val SWIPE_MAX_MS = 700L

    /** "v1.6.0" / "1.6" → [1, 6, 0]; null when there is no leading number. */
    fun parseVersion(text: String?): IntArray? {
        if (text.isNullOrBlank()) return null
        var s = text.trim()
        if (s.startsWith("v", true)) s = s.substring(1)
        var end = 0
        while (end < s.length && (s[end].isDigit() || s[end] == '.')) end++
        if (end == 0) return null
        val nums = s.substring(0, end).split('.').filter { it.isNotEmpty() }.map { it.toIntOrNull() ?: return null }
        return if (nums.isEmpty()) null else nums.toIntArray()
    }

    /** True when [a] is older than [b]. Missing segments count as 0, so 1.6 == 1.6.0. */
    fun isOlder(a: String?, b: String?): Boolean {
        val y = parseVersion(b) ?: return false
        val x = parseVersion(a) ?: return true
        for (i in 0 until maxOf(x.size, y.size)) {
            val p = x.getOrElse(i) { 0 }
            val q = y.getOrElse(i) { 0 }
            if (p != q) return p < q
        }
        return false
    }

    fun isNewer(current: String?, latest: String?): Boolean = isOlder(current, latest)

    /**
     * Whether a bundle may be installed on this build: newer than the running native version and not requiring a newer
     * APK. A single very old device must be told to install the APK instead of receiving a UI it cannot drive.
     */
    fun decide(nativeVersion: String, bundleVersion: String?, minNative: String?): Decision = when {
        bundleVersion == null -> Decision(DecisionKind.NONE, null)
        isOlder(nativeVersion, minNative) -> Decision(DecisionKind.NEEDS_NATIVE, minNative)
        isOlder(nativeVersion, bundleVersion) -> Decision(DecisionKind.AVAILABLE, bundleVersion)
        else -> Decision(DecisionKind.UP_TO_DATE, bundleVersion)
    }

    enum class DecisionKind { NONE, NEEDS_NATIVE, AVAILABLE, UP_TO_DATE }

    data class Decision(val kind: DecisionKind, val version: String?)

    /** Rejects absolute paths, drive letters, `..`, control characters and Windows-hostile names. */
    fun safeRelativePath(path: String?): String? {
        if (path.isNullOrBlank() || path.length > 200) return null
        val p = path.replace('\\', '/').trim()
        if (p.startsWith("/") || p.contains(':') || p.contains('\u0000')) return null
        val parts = p.split('/').filter { it.isNotEmpty() }
        if (parts.isEmpty()) return null
        for (part in parts) {
            if (part == "." || part == "..") return null
            if (part.endsWith(" ") || part.endsWith(".")) return null
            if (part.any { it in "<>\"|?*" }) return null
        }
        return parts.joinToString("/")
    }

    fun hex(bytes: ByteArray): String {
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) { val v = b.toInt() and 0xFF; sb.append("0123456789abcdef"[v shr 4]).append("0123456789abcdef"[v and 0x0F]) }
        return sb.toString()
    }

    /**
     * Start-up decision from the pointer + health record. Returns the version to run, or null for the built-in UI,
     * plus why. Kept pure so the "brick" rule is testable: an activated bundle that never reported health twice in a
     * row is dropped.
     */
    data class Startup(val version: String?, val action: String, val reason: String?)

    fun startup(pointerVersion: String?, previous: String?, attempts: Int, healthyVersion: String?, nativeVersion: String, minNative: String?, manifestOk: Boolean, dirExists: Boolean): Startup {
        if (pointerVersion == null) return Startup(null, "keep", "no bundle")
        if (!dirExists || !manifestOk) return Startup(previous, "rollback", "bundle missing or unreadable")
        if (isOlder(nativeVersion, minNative)) return Startup(previous, "rollback", "native build older than the bundle")
        val healthy = healthyVersion == pointerVersion
        if (!healthy && attempts >= 1) return Startup(previous, "rollback", "bundle never reported healthy")
        return Startup(pointerVersion, if (healthy) "keep" else "pending", if (healthy) null else "waiting for health")
    }

    /** Gesture key from a pointer path, identical to the JS `gestures()` rule and the desktop GestureKeys.FromDrag. */
    fun gesture(dx: Double, dy: Double, durationMs: Long, longPressFired: Boolean = false, doubleTap: Boolean = false): String {
        if (longPressFired) return "longPress"
        if (doubleTap) return "doubleTap"
        val ax = kotlin.math.abs(dx); val ay = kotlin.math.abs(dy)
        if (maxOf(ax, ay) >= SWIPE_MIN_PX && durationMs <= SWIPE_MAX_MS)
            return if (ax >= ay) (if (dx > 0) "swipeRight" else "swipeLeft") else (if (dy > 0) "swipeDown" else "swipeUp")
        return "tap"
    }
}
