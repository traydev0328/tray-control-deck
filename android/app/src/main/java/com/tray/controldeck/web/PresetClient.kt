package com.tray.controldeck.web

import android.content.Context
import com.tray.controldeck.BuildConfig
import com.tray.controldeck.protocol.jsonOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Community deck preset store on the tablet (v1.6.0).
 *
 * The catalogue is a public HTTPS JSON list; the player cannot fetch it itself (the WebView runs with
 * `connect-src 'none'`), so the native side reads it, caches the last good copy and hands summaries to the UI.
 * Presets that ship inside the APK / active bundle (`presets/<name>.json`) are always listed, so the store still works on a
 * tablet without internet. Import itself is done by the PC (preset.import over the deck session), which sanitises the
 * deck: no privileged actions, risky actions forced to confirm, local paths removed.
 */
object PresetClient {
    const val CATALOG_URL = "https://tray-control-deck.pages.dev/api/presets"
    private const val MAX_BYTES = 2 * 1024 * 1024

    private fun cacheFile(ctx: Context) = File(ctx.filesDir, "presets/catalog.json")

    fun bundled(ctx: Context): List<JSONObject> {
        val out = mutableListOf<JSONObject>()
        val roots = mutableListOf<File>()
        val active = BundleManager.activeVersion(ctx)
        if (active != null) roots.add(File(BundleManager.dirFor(ctx, active), "presets"))
        try { ctx.assets.list("presets")?.forEach { name -> if (name.endsWith(".json")) BundleAssets(ctx).read("presets/$name")?.let { out.addAll(parse(it)) } } } catch (_: Exception) { }
        roots.forEach { dir -> if (dir.isDirectory) dir.listFiles { f -> f.name.endsWith(".json") }?.sortedBy { it.name }?.take(100)?.forEach { f ->
            runCatching { if (f.length() <= MAX_BYTES) out.addAll(parse(f.readText())) }
        } }
        return out.distinctBy { it.optString("id") }
    }

    private fun parse(text: String): List<JSONObject> {
        val root = runCatching { JSONObject(text) }.getOrNull() ?: runCatching { JSONObject().put("presets", JSONArray(text)) }.getOrNull() ?: return emptyList()
        val arr = root.optJSONArray("presets") ?: return emptyList()
        val list = mutableListOf<JSONObject>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.optString("id", "")
            if (id.length !in 3..48 || o.optString("name", "").isEmpty()) continue
            list.add(o)
        }
        return list
    }

    /** Last good catalogue from the network (null when never fetched). */
    private fun cached(ctx: Context): List<JSONObject> {
        val f = cacheFile(ctx)
        return if (f.isFile) runCatching { parse(f.readText()) }.getOrDefault(emptyList()) else emptyList()
    }

    /** Summary rows for the store UI (no profile bodies). */
    fun summaries(presets: List<JSONObject>): JSONArray {
        val arr = JSONArray()
        for (p in presets) {
            val profile = p.optJSONObject("profile")
            arr.put(JSONObject()
                .put("id", p.optString("id")).put("name", p.optString("name"))
                .put("names", p.optJSONObject("names") ?: JSONObject.NULL)
                .put("author", p.optString("author", "")).put("description", p.optString("description", ""))
                .put("descriptions", p.optJSONObject("descriptions") ?: JSONObject.NULL)
                .put("tags", p.optJSONArray("tags") ?: JSONArray())
                .put("category", p.optString("category", "general"))
                .put("downloads", p.optInt("downloads", 0))
                .put("pages", profile?.optJSONArray("pages")?.length() ?: 0)
                .put("bundled", p.optBoolean("bundled", false)))
        }
        return arr
    }

    suspend fun list(ctx: Context, http: OkHttpClient, force: Boolean = false): kotlinx.serialization.json.JsonElement = withContext(Dispatchers.IO) {
        var error: String? = null
        var remote = if (force) emptyList() else cached(ctx)
        if (force || remote.isEmpty()) try {
            val req = Request.Builder().url(CATALOG_URL).header("User-Agent", "TRAY-Deck/${BuildConfig.VERSION_NAME}").build()
            http.newCall(req).execute().use { r ->
                if (!r.isSuccessful) error = "HTTP ${r.code}"
                else {
                    val text = r.body?.string() ?: ""
                    if (text.isEmpty() || text.length > MAX_BYTES) error = "catalogue size out of range"
                    else {
                        remote = parse(text)
                        if (remote.isNotEmpty()) runCatching {
                            cacheFile(ctx).parentFile?.mkdirs()
                            cacheFile(ctx).writeText(text)
                        }
                    }
                }
            }
        } catch (e: Exception) { error = e.message ?: e.javaClass.simpleName }
        val all = bundled(ctx) + remote.filter { p -> bundled(ctx).none { it.optString("id") == p.optString("id") } }
        val out = JSONObject().put("ok", true).put("presets", summaries(all)).put("cached", remote.isNotEmpty())
        if (error != null) out.put("error", error)
        com.tray.controldeck.protocol.DeckJson.parseToJsonElement(out.toString())
    }

    /** The full preset (with its profile) for an id, from the bundle first and then the cached catalogue. */
    fun find(ctx: Context, id: String): JSONObject? =
        bundled(ctx).firstOrNull { it.optString("id") == id } ?: cached(ctx).firstOrNull { it.optString("id") == id }
}

/** Small helper for reading an asset as text (the WebView's AssetServer does the same for the page). */
class BundleAssets(private val ctx: Context) {
    fun read(name: String): String? = try {
        ctx.assets.open(name).bufferedReader().use { it.readText() }
    } catch (_: Exception) { null }
}
