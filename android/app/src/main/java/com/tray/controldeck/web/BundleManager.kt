package com.tray.controldeck.web

import android.content.Context
import com.tray.controldeck.BuildConfig
import com.tray.controldeck.protocol.BundleRules
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.zip.ZipFile

/**
 * OTA full-source hot update (v1.6.0) for the Android player.
 *
 * The APK keeps the native engine; the UI, themes, language packs, presets and the action catalogue arrive as one ZIP.
 * The bundle is downloaded to the app's own folder, hashed while streaming, unpacked into a fresh `bundles/{version}`
 * directory, verified file by file against `bundle.json`, and only then becomes the active one through a one-line
 * pointer file. `AssetServer` serves `/ui/...` from that directory when it exists and from the APK assets otherwise.
 *
 * A bundle that never paints is dropped: the page reports health once it has rendered, and if the next start finds no
 * health record (or the watchdog fires ~6 s after load without one) the pointer goes back to the previous bundle, or to
 * the built-in UI when there is none.
 */
object BundleManager {
    const val MANIFEST_URL = "https://tray-control-deck.pages.dev/api/version"
    private const val HEALTH_DELAY_MS = 6_000L

    private fun root(ctx: Context) = File(ctx.filesDir, "bundles").apply { mkdirs() }
    private fun bundlesDir(ctx: Context) = File(root(ctx), "bundles").apply { mkdirs() }
    private fun pointerFile(ctx: Context) = File(root(ctx), BundleRules.POINTER_NAME)
    private fun healthFile(ctx: Context) = File(root(ctx), "health.json")

    private fun readPointer(ctx: Context): JSONObject? = try {
        val f = pointerFile(ctx)
        if (!f.exists()) null else JSONObject(f.readText())
    } catch (_: Exception) { null }

    private fun writePointer(ctx: Context, version: String?, previous: String?, attempts: Int) {
        val f = pointerFile(ctx)
        if (version == null) { f.delete(); return }
        val o = JSONObject().put("version", version).put("attempts", attempts).put("activatedAt", System.currentTimeMillis())
        if (previous != null) o.put("previous", previous) else o.remove("previous")
        atomicWrite(f, o.toString().toByteArray())
    }

    private fun atomicWrite(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, target.name + ".tmp")
        tmp.outputStream().use { it.write(bytes); it.fd.sync() }
        if (!tmp.renameTo(target)) { target.delete(); tmp.renameTo(target) }
    }

    private fun readHealth(ctx: Context): String? = try {
        val f = healthFile(ctx)
        if (!f.exists()) null else JSONObject(f.readText()).optString("version", "")
    } catch (_: Exception) { null }

    fun activeVersion(ctx: Context): String? {
        val v = readPointer(ctx)?.optString("version", "")?.takeIf { it.isNotEmpty() } ?: return null
        if (BundleRules.safeRelativePath(v) != v) return null
        return if (bundleFile(ctx, v, "deck/index.html").isFile) v else null
    }

    fun dirFor(ctx: Context, version: String): File = File(bundlesDir(ctx), version)

    private fun bundleFile(ctx: Context, version: String, rel: String): File {
        val safe = BundleRules.safeRelativePath(rel) ?: return File("/nonexistent")
        return File(dirFor(ctx, version), safe.replace('/', File.separatorChar))
    }

    /** The active bundle's UI file for a `/ui/...` request, or null to use the copy inside the APK. */
    fun uiFile(ctx: Context, name: String): File? {
        val v = activeVersion(ctx) ?: return null
        val f = bundleFile(ctx, v, "deck/" + name)
        return if (f.isFile && f.length() in 1..BundleRules.MAX_SINGLE_FILE) f else null
    }

    fun manifestOf(ctx: Context, version: String): JSONObject? = try {
        val f = bundleFile(ctx, version, BundleRules.MANIFEST_NAME)
        if (f.isFile) JSONObject(f.readText()) else null
    } catch (_: Exception) { null }

    /** Start-up: honour the brick rule before the WebView shows anything. */
    fun decideStartup(ctx: Context): BundleRules.Startup {
        val p = readPointer(ctx) ?: return BundleRules.Startup(null, "keep", "no bundle")
        val v = p.optString("version", "")
        val prev = p.optString("previous", "").takeIf { it.isNotEmpty() }
        val attempts = p.optInt("attempts", 0)
        val manifest = manifestOf(ctx, v)
        val dirExists = v.isNotEmpty() && dirFor(ctx, v).isDirectory
        val startup = BundleRules.startup(
            v, prev, attempts, readHealth(ctx), BuildConfig.VERSION_NAME,
            manifest?.optString("minNativeVersion", "0.0.0"), manifest != null, dirExists
        )
        when (startup.action) {
            "rollback" -> swapBack(ctx, prev, startup.reason ?: "startup")
            "pending" -> writePointer(ctx, v, prev, attempts + 1)
        }
        return startup
    }

    private fun swapBack(ctx: Context, previous: String?, reason: String): String? {
        val prevOk = previous != null && dirFor(ctx, previous).let { it.isDirectory && bundleFile(ctx, previous, BundleRules.MANIFEST_NAME).exists() }
        if (prevOk) {
            writePointer(ctx, previous, null, 0)
            atomicWrite(healthFile(ctx), JSONObject().put("version", previous).put("ok", true).put("reason", "rolled back: $reason").toString().toByteArray())
            return previous
        }
        pointerFile(ctx).delete()
        runCatching { atomicWrite(healthFile(ctx), JSONObject().put("version", "builtin").put("ok", true).put("reason", "rolled back to built-in: $reason").toString().toByteArray()) }
        return null
    }

    fun rollback(ctx: Context, reason: String = "user"): Boolean {
        val p = readPointer(ctx) ?: return false
        swapBack(ctx, p.optString("previous", "").takeIf { it.isNotEmpty() }, reason)
        return true
    }

    fun markHealthy(ctx: Context, version: String? = null): Boolean {
        val p = readPointer(ctx) ?: return false
        val v = p.optString("version", "")
        if (version != null && version != v) return false
        runCatching {
            atomicWrite(healthFile(ctx), JSONObject().put("version", v).put("ok", true).put("at", System.currentTimeMillis()).toString().toByteArray())
            if (p.optInt("attempts", 0) != 0) writePointer(ctx, v, p.optString("previous", "").takeIf { it.isNotEmpty() }, 0)
        }
        return true
    }

    /**
     * Watchdog: if the page has not reported health [HEALTH_DELAY_MS] after load, the bundle is not rendering — roll
     * back and let the caller reload. Cancelled when the page reports health first.
     */
    suspend fun watchdog(ctx: Context, expectedVersion: String?): Boolean {
        if (expectedVersion == null) return false
        kotlinx.coroutines.delay(HEALTH_DELAY_MS)
        if (readHealth(ctx) == expectedVersion) return false
        if (activeVersion(ctx) != expectedVersion) return false
        rollback(ctx, "no health within ${HEALTH_DELAY_MS / 1000}s")
        return true
    }

    fun minNativeVersion(ctx: Context): String =
        activeVersion(ctx)?.let { manifestOf(ctx, it)?.optString("minNativeVersion", BuildConfig.VERSION_NAME) } ?: BuildConfig.VERSION_NAME

    fun state(ctx: Context): JSONObject {
        val p = readPointer(ctx)
        val v = p?.optString("version", "")?.takeIf { it.isNotEmpty() }
        val installed = JSONArray()
        bundlesDir(ctx).listFiles()?.filter { it.isDirectory && !it.name.startsWith(".") }?.sortedByDescending { it.name }?.forEach { d ->
            var bytes = 0L
            d.walkTopDown().forEach { if (it.isFile) bytes += it.length() }
            installed.put(JSONObject().put("version", d.name).put("bytes", bytes).put("active", d.name == v))
        }
        return JSONObject()
            .put("nativeVersion", BuildConfig.VERSION_NAME)
            .put("activeVersion", v ?: JSONObject.NULL)
            .put("previousVersion", p?.optString("previous", "")?.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
            .put("attempts", p?.optInt("attempts", 0) ?: 0)
            .put("healthy", readHealth(ctx) == (v ?: "builtin"))
            .put("installed", installed)
            .put("dir", root(ctx).absolutePath)
    }

    /** Parses the `bundle` block of the public version manifest; a manifest without one is a normal "nothing to do". */
    fun parseOffer(manifestJson: String, activeVersion: String? = null): JSONObject {
        val root = JSONObject(manifestJson)
        if (root.has("ok") && !root.optBoolean("ok", true)) {
            return JSONObject().put("ok", false).put("error", root.optString("error", "manifest error"))
        }
        val node = when {
            root.has("bundle") && root.opt("bundle") is JSONObject -> root.getJSONObject("bundle")
            root.has("bundles") && root.opt("bundles") is JSONArray -> {
                val arr = root.getJSONArray("bundles")
                (0 until arr.length()).map { arr.optJSONObject(it) }
                    .firstOrNull { it != null && (it.optString("platform") == "Android" || it.optString("platform") == "any" || !it.has("platform")) }
            }
            else -> null
        } ?: return JSONObject().put("ok", true).put("available", false)
        val version = node.optString("version", "")
        val minNative = node.optString("minNativeVersion", node.optString("minNative", "0"))
        val sha = node.optString("sha256", "")
        val name = node.optString("fileName", "")
        val url = node.optString("downloadUrl", node.optString("url", ""))
        val size = node.optLong("size", 0)
        if (version.isEmpty() || name.isEmpty() || !url.startsWith("https://", true))
            return JSONObject().put("ok", false).put("error", "bundle entry is incomplete")
        if (sha.length != 64 || !sha.all { it.isDigit() || it in 'a'..'f' || it in 'A'..'F' })
            return JSONObject().put("ok", false).put("error", "bundle entry has no SHA-256")
        if (size > BundleRules.MAX_BUNDLE_BYTES) return JSONObject().put("ok", false).put("error", "bundle is larger than the limit")
        val decision = BundleRules.decide(BuildConfig.VERSION_NAME, version, minNative)
        var available = decision.kind == BundleRules.DecisionKind.AVAILABLE
        if (!available && decision.kind == BundleRules.DecisionKind.UP_TO_DATE && activeVersion.isNullOrEmpty()) available = true // repair
        return JSONObject()
            .put("ok", true).put("native", BuildConfig.VERSION_NAME).put("version", version).put("minNativeVersion", minNative)
            .put("available", available)
            .put("requiresNativeUpdate", decision.kind == BundleRules.DecisionKind.NEEDS_NATIVE)
            .put("fileName", name).put("size", size).put("sha256", sha.lowercase()).put("downloadUrl", url)
            .put("fileCount", node.optInt("fileCount", 0)).put("notesUrl", node.optString("notesUrl", ""))
    }

    suspend fun check(http: OkHttpClient, url: String = MANIFEST_URL, activeVersion: String? = null): JSONObject = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url(url).header("User-Agent", "TRAY-Deck/${BuildConfig.VERSION_NAME}").build()
            http.newCall(req).execute().use { r ->
                if (!r.isSuccessful) return@withContext JSONObject().put("ok", false).put("error", "HTTP ${r.code}")
                val text = r.body?.string() ?: ""
                if (text.isEmpty() || text.length > 512 * 1024) return@withContext JSONObject().put("ok", false).put("error", "manifest size out of range")
                parseOffer(text, activeVersion)
            }
        } catch (e: Exception) { JSONObject().put("ok", false).put("error", e.message ?: e.javaClass.simpleName) }
    }

    suspend fun apply(ctx: Context, http: OkHttpClient, offer: JSONObject, onProgress: (Int) -> Unit): JSONObject = withContext(Dispatchers.IO) {
        val version = offer.optString("version", "")
        val sha = offer.optString("sha256", "")
        val url = offer.optString("downloadUrl", "")
        val name = offer.optString("fileName", "").replace(Regex("[^A-Za-z0-9._-]"), "_")
        if (version.isEmpty() || sha.length != 64 || !url.startsWith("https://", true) || !name.endsWith(".zip", true))
            return@withContext JSONObject().put("ok", false).put("error", "bundle offer is incomplete")
        val dl = File(ctx.getExternalFilesDir(null) ?: ctx.filesDir, "bundles").apply { mkdirs() }
        val part = File(dl, "$name.part")
        val zip = File(dl, name)
        try {
            val req = Request.Builder().url(url).header("User-Agent", "TRAY-Deck/${BuildConfig.VERSION_NAME}").build()
            val digest = MessageDigest.getInstance("SHA-256")
            var done = 0L
            http.newCall(req).execute().use { r ->
                if (!r.isSuccessful) return@withContext JSONObject().put("ok", false).put("error", "HTTP ${r.code}")
                val body = r.body ?: return@withContext JSONObject().put("ok", false).put("error", "empty body")
                val total = body.contentLength().takeIf { it > 0 } ?: 1L
                if (total > BundleRules.MAX_BUNDLE_BYTES) return@withContext JSONObject().put("ok", false).put("error", "bundle is larger than the limit")
                part.outputStream().use { out ->
                    body.byteStream().use { input ->
                        val buf = ByteArray(1 shl 16)
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            done += n
                            if (done > BundleRules.MAX_BUNDLE_BYTES) { part.delete(); return@withContext JSONObject().put("ok", false).put("error", "bundle is larger than the limit") }
                            digest.update(buf, 0, n); out.write(buf, 0, n)
                            onProgress(((done * 100) / total).toInt().coerceIn(0, 100))
                        }
                    }
                }
            }
            val hash = BundleRules.hex(digest.digest())
            if (!hash.equals(sha, true)) {
                part.delete()
                return@withContext JSONObject().put("ok", false).put("error", "SHA-256 mismatch").put("sha256", hash)
            }
            if (zip.exists()) zip.delete()
            if (!part.renameTo(zip)) return@withContext JSONObject().put("ok", false).put("error", "could not finalise the download")
            onProgress(100)
            val staged = stage(ctx, zip, version)
            if (!staged.optBoolean("ok")) return@withContext staged
            activate(ctx, version)
            staged.put("activated", true).put("state", state(ctx))
        } catch (e: Exception) {
            runCatching { part.delete() }
            JSONObject().put("ok", false).put("error", e.message ?: e.javaClass.simpleName)
        }
    }

    /** Unpacks into a staging folder, verifies every file, then renames — the visible bundle directory is never half-written. */
    private fun stage(ctx: Context, zipFile: File, expectVersion: String): JSONObject {
        val work = File(bundlesDir(ctx), ".staging-" + java.util.UUID.randomUUID().toString().take(8))
        if (!work.mkdirs()) return JSONObject().put("ok", false).put("error", "could not create the staging folder")
        var files = 0
        var bytes = 0L
        val hashes = HashMap<String, String>()
        try {
            ZipFile(zipFile).use { zf ->
                if (zf.size() > BundleRules.MAX_FILES) return JSONObject().put("ok", false).put("error", "too many files in the bundle")
                for (entry in zf.entries()) {
                    if (entry.isDirectory) continue
                    val rel = BundleRules.safeRelativePath(entry.name) ?: run { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "unsafe path in bundle: ${entry.name}") }
                    if (hashes.containsKey(rel)) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "duplicate path in bundle: $rel") }
                    if (entry.size > BundleRules.MAX_SINGLE_FILE) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "file too large: $rel") }
                    bytes += entry.size
                    if (bytes > BundleRules.MAX_BUNDLE_BYTES) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "bundle expands past the limit") }
                    val target = File(work, rel.replace('/', File.separatorChar))
                    target.parentFile?.mkdirs()
                    val md = MessageDigest.getInstance("SHA-256")
                    zf.getInputStream(entry).use { input ->
                        target.outputStream().use { out ->
                            val buf = ByteArray(1 shl 16)
                            var total = 0L
                            while (true) {
                                val n = input.read(buf)
                                if (n <= 0) break
                                total += n
                                if (total > BundleRules.MAX_SINGLE_FILE) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "file too large: $rel") }
                                md.update(buf, 0, n); out.write(buf, 0, n)
                            }
                        }
                    }
                    hashes[rel] = BundleRules.hex(md.digest())
                    files++
                }
            }
            val manifestFile = File(work, BundleRules.MANIFEST_NAME)
            if (!manifestFile.isFile) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "bundle.json is missing") }
            val manifest = JSONObject(manifestFile.readText())
            val version = manifest.optString("version", "")
            if (version != expectVersion) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "version mismatch: zip says $version") }
            val listed = HashSet<String>()
            val arr = manifest.optJSONArray("files") ?: JSONArray()
            for (i in 0 until arr.length()) {
                val f = arr.optJSONObject(i) ?: continue
                val rel = BundleRules.safeRelativePath(f.optString("path", "")) ?: run { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "manifest lists an unsafe path") }
                listed.add(rel)
                val actual = hashes[rel] ?: run { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "manifest file missing from the zip: $rel") }
                if (!actual.equals(f.optString("sha256", ""), true)) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "hash mismatch: $rel") }
                val size = f.optLong("bytes", -1)
                if (size >= 0 && File(work, rel.replace('/', File.separatorChar)).length() != size) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "size mismatch: $rel") }
            }
            for (key in hashes.keys) if (key != BundleRules.MANIFEST_NAME && key !in listed) {
                work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "file not listed in bundle.json: $key")
            }
            val dest = dirFor(ctx, version)
            if (BundleRules.safeRelativePath(version) != version) { work.deleteRecursively(); return JSONObject().put("ok", false).put("error", "version is not a safe folder name") }
            if (dest.exists()) dest.deleteRecursively()
            if (!work.renameTo(dest)) { work.copyRecursively(dest, overwrite = true); work.deleteRecursively() }
            return JSONObject().put("ok", true).put("version", version).put("files", files).put("bytes", bytes).put("dir", dest.absolutePath)
        } catch (e: Exception) {
            runCatching { work.deleteRecursively() }
            return JSONObject().put("ok", false).put("error", e.message ?: e.javaClass.simpleName)
        }
    }

    private fun activate(ctx: Context, version: String) {
        val p = readPointer(ctx)
        val prev = p?.optString("version", "")?.takeIf { it.isNotEmpty() && it != version }
        writePointer(ctx, version, prev, 0)
        healthFile(ctx).delete()
        // keep at most three installed bundles: active, previous, newest
        bundlesDir(ctx).listFiles()?.filter { it.isDirectory && !it.name.startsWith(".") }
            ?.sortedByDescending { it.lastModified() }
            ?.drop(3)?.forEach { runCatching { it.deleteRecursively() } }
    }
}
