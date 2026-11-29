package com.tray.controldeck.web

import com.tray.controldeck.net.label
import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import com.tray.controldeck.BuildConfig
import com.tray.controldeck.DeckApp
import com.tray.controldeck.DeviceStatus
import com.tray.controldeck.data.AssetCache
import com.tray.controldeck.net.DeckEvent
import com.tray.controldeck.net.LinkState
import com.tray.controldeck.net.TelemetryStore
import com.tray.controldeck.protocol.Crockford
import com.tray.controldeck.protocol.DeckJson
import com.tray.controldeck.protocol.Profile
import com.tray.controldeck.protocol.QrPayload
import com.tray.controldeck.protocol.jsonOf
import com.tray.controldeck.protocol.bool
import com.tray.controldeck.protocol.str
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.json.*
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import com.tray.controldeck.protocol.Ui
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONObject

/**
 * Hosts the HTML Player UI (assets/ui) inside a WebView. All content is local: /ui/... from APK assets and
 * /files/{sha256} from the verified asset cache. Every other URL is refused, so the page can never reach the network.
 */
const val ORIGIN = "https://appassets.androidplatform.net"

class AssetServer(private val ctx: Context, private val cache: AssetCache) : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val u = request.url
        return "${u.scheme}://${u.host}" != ORIGIN // allow internal reloads/lang switches, block outside URLs
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
        val url = request.url
        if ("${url.scheme}://${url.host}" != ORIGIN) return deny()
        val path = url.path ?: return deny()
        return when {
            path.startsWith("/ui/") -> {
                val name = path.removePrefix("/ui/")
                if (name.contains("..")) deny()
                else {
                    // v1.6.0: an active OTA bundle wins over the copy inside the APK; a missing file falls back to it.
                    val hot = BundleManager.uiFile(ctx, name)
                    if (hot != null) WebResourceResponse(mimeOf(name), "utf-8", FileInputStream(hot))
                    else try { WebResourceResponse(mimeOf(name), "utf-8", ctx.assets.open("ui/$name")) } catch (_: Exception) { notFound() }
                }
            }
            path.startsWith("/files/") -> serveFile(path.removePrefix("/files/"), request.requestHeaders["Range"] ?: request.requestHeaders["range"])
            else -> notFound()
        }
    }

    private fun serveFile(hash: String, range: String?): WebResourceResponse {
        if (!AssetCache.HASH.matches(hash)) return deny()
        val f = cache.file(hash)
        if (!f.exists()) return notFound()
        val mime = sniff(f)
        val len = f.length()
        val headers = mutableMapOf("Accept-Ranges" to "bytes", "Cache-Control" to "max-age=31536000, immutable")
        val m = range?.let { Regex("bytes=(\\d*)-(\\d*)").find(it) }
        if (m != null) {
            val start = m.groupValues[1].toLongOrNull() ?: 0
            val end = (m.groupValues[2].toLongOrNull() ?: (len - 1)).coerceAtMost(len - 1)
            if (start > end || start >= len) return WebResourceResponse(mime, null, 416, "Range Not Satisfiable", headers, ByteArray(0).inputStream())
            val stream = FileInputStream(f).apply { skipFully(this, start) }
            headers["Content-Range"] = "bytes $start-$end/$len"
            headers["Content-Length"] = (end - start + 1).toString()
            return WebResourceResponse(mime, null, 206, "Partial Content", headers, LimitedStream(stream, end - start + 1))
        }
        headers["Content-Length"] = len.toString()
        return WebResourceResponse(mime, null, 200, "OK", headers, FileInputStream(f))
    }

    private fun skipFully(s: InputStream, n: Long) { var left = n; while (left > 0) { val k = s.skip(left); if (k <= 0) break; left -= k } }

    private class LimitedStream(private val src: InputStream, private var left: Long) : InputStream() {
        override fun read(): Int = if (left <= 0) -1 else src.read().also { if (it >= 0) left-- }
        override fun read(b: ByteArray, off: Int, len: Int): Int { if (left <= 0) return -1; val n = src.read(b, off, minOf(len.toLong(), left).toInt()); if (n > 0) left -= n; return n }
        override fun close() = src.close()
    }

    private fun deny() = WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArray(0).inputStream())
    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArray(0).inputStream())

    companion object {
        fun mimeOf(name: String) = when (name.substringAfterLast('.')) { "html" -> "text/html"; "css" -> "text/css"; "js" -> "text/javascript"; "svg" -> "image/svg+xml"; "png" -> "image/png"; "json" -> "application/json"; "woff2" -> "font/woff2"; else -> "application/octet-stream" }
        fun sniff(f: File): String {
            val b = ByteArray(16); val n = f.inputStream().use { it.read(b) }
            fun at(i: Int, vararg v: Int) = n >= i + v.size && v.indices.all { b[i + it].toInt() and 0xFF == v[it] }
            return when {
                at(0, 0x89, 0x50, 0x4E, 0x47) -> "image/png"; at(0, 0xFF, 0xD8, 0xFF) -> "image/jpeg"; at(0, 0x47, 0x49, 0x46) -> "image/gif"
                at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50) -> "image/webp"
                at(4, 0x66, 0x74, 0x79, 0x70) -> "video/mp4"; at(0, 0x1A, 0x45, 0xDF, 0xA3) -> "video/webm"
                String(b, 0, maxOf(0, n)).trimStart().startsWith("<") -> "image/svg+xml"
                else -> "application/octet-stream"
            }
        }
    }
}

/** Host-side hooks the bridge needs from the Activity. */
interface HostUi {
    fun requestQrScan(onResult: (JsonObject) -> Unit)
    fun setAmbientScreen(active: Boolean, brightness: Float)
    fun setOverlayOpen(open: Boolean)
    fun applyKeepOn()
    /** v1.6.0: fingerprint/face/device-credential prompt for a locked button. */
    fun requestBiometric(title: String, subtitle: String, onResult: (JsonObject) -> Unit)
    /** v1.6.0: pick a deck backup file and hand back its text (SAF, read-only). */
    fun requestDocument(onResult: (JsonObject) -> Unit)
    /** v1.6.0: ask for the microphone only when the sound-reactive theme is switched on. */
    fun requestMicPermission(onResult: (Boolean) -> Unit)
}

/**
 * JS ↔ native bridge. JS can only call these whitelisted methods; it never gets raw network access, file paths or secrets.
 * Native → JS uses window.deck.emit(type, json).
 */
class DeckBridge(private val app: DeckApp, private val web: WebView, private val host: HostUi, private val scope: CoroutineScope) {
    private val client = app.client
    private val seq = AtomicInteger()
    private val pendingTele = ConcurrentHashMap<String, JsonObject>()
    private val jobs = mutableListOf<Job>()

    fun emit(type: String, payload: JsonElement?) {
        val js = "window.deck&&window.deck.emit(${JsonPrimitive(type)},${payload ?: JsonNull})"
        web.post { web.evaluateJavascript(js, null) }
    }

    private fun resolve(id: String, payload: JsonElement) = web.post { web.evaluateJavascript("window.deck.resolve(${JsonPrimitive(id)},$payload)", null) }

    private fun async(block: suspend () -> JsonElement): String {
        val id = "p" + seq.incrementAndGet()
        scope.launch { val r = try { block() } catch (e: Exception) { jsonOf("ok" to false, "message" to (e.message ?: e.javaClass.simpleName)) }; resolve(id, r) }
        return jsonOf("pending" to id).toString()
    }

    private fun linkJson(): JsonObject {
        val st = client.state.value; val err = client.error.value
        return jsonOf("state" to st.name, "ko" to st.label(), "canControl" to st.canControl, "paired" to (client.creds.load() != null), "host" to client.hostName.value,
            "error" to err?.let { jsonOf("code" to it.code, "message" to it.message, "hint" to it.hint) })
    }

    private fun profileJson(p: Profile?): JsonElement = p?.let { DeckJson.encodeToJsonElement(Profile.serializer(), it) } ?: JsonNull
    private fun catalogJson() = buildJsonObject { client.telemetry.catalog.value.forEach { (k, m) -> put(k, jsonOf("name" to m.name, "unit" to m.unit, "group" to m.group, "status" to m.status, "kind" to m.kind)) } }
    private fun runsJson() = buildJsonObject { client.tileRuns.value.forEach { (k, r) -> put(k, jsonOf("state" to r.state.name, "message" to r.message, "code" to r.code, "progress" to r.progress)) } }
    private fun deviceJson() = jsonOf("battery" to DeviceStatus.battery.value, "charging" to DeviceStatus.charging.value, "thermal" to DeviceStatus.thermal.value)
    private fun prefsJson() = with(app.prefs) { jsonOf("keepOn" to keepScreenOn, "loopPages" to (loopPages ?: JsonNull), "reduceMotion" to reduceMotion, "showRtt" to showRtt, "ambientSec" to ambientOverrideSec, "pinned" to pinned, "lastPage" to lastPage, "haptics" to haptics, "hapticStrength" to hapticStrength, "gfx" to gfx, "perf" to perf, "mic" to mic) }
    private fun valueJson(v: TelemetryStore.Value) = jsonOf("v" to v.v, "s" to v.status.takeIf { it != "OK" }, "ts" to v.ts, "t" to v.text)

    /** Start pushing state to the page. */
    fun start() {
        client.telemetry.listener = { id, v, snapshot ->
            if (snapshot) emit("teleHist", buildJsonObject { put(id, JsonArray(v.history.map { (t, x) -> JsonArray(listOf(JsonPrimitive(t), x?.let { JsonPrimitive(it) } ?: JsonNull)) })) })
            pendingTele[id] = valueJson(v)
        }
        jobs += scope.launch { combine(client.state, client.error, client.hostName) { _, _, _ -> }.collect { emit("state", linkJson()) } }
        jobs += scope.launch { client.profile.collect { emit("profile", profileJson(it)) } }
        jobs += scope.launch { client.sync.collect { s -> emit("sync", s?.let { jsonOf("phase" to it.phase, "received" to it.received, "total" to it.total) }) } }
        jobs += scope.launch { client.appState.collect { emit("appState", it) } }
        jobs += scope.launch { client.mediaState.collect { emit("media", it) } }
        jobs += scope.launch { client.spectrum.collect { s -> emit("spectrum", s?.let { JsonArray(it.map { v -> JsonPrimitive(v) }) }) } }
        jobs += scope.launch { client.pcUpdate.collect { s -> emit("pcUpdate", s) } }
        jobs += scope.launch { client.tileRuns.collect { emit("runs", runsJson()) } }
        jobs += scope.launch { client.controlReadback.collect { m -> emit("readback", buildJsonObject { m.forEach { (k, v) -> put(k, v) } }) } }
        // v2.0.0 live surfaces: app chip, clipboard, mixer and the screen mini-view frames
        jobs += scope.launch { client.foreground.collect { f -> emit("foreground", f?.let { jsonOf("process" to it.process, "title" to it.title, "pid" to it.pid, "at" to it.at) }) } }
        jobs += scope.launch { client.clipboard.collect { emit("clipboard", it) } }
        jobs += scope.launch { client.mixer.collect { emit("mixer", it) } }
        jobs += scope.launch { client.screenFrame.collect { emit("screenFrame", it) } }
        jobs += scope.launch { client.telemetry.catalog.collect { emit("catalog", catalogJson()) } }
        jobs += scope.launch { combine(DeviceStatus.battery, DeviceStatus.charging, DeviceStatus.thermal) { _, _, _ -> }.collect { emit("device", deviceJson()); host.applyKeepOn() } }
        jobs += scope.launch {
            client.events.collect { e ->
                emit("event", when (e) {
                    is DeckEvent.PageSuggest -> jsonOf("kind" to "pageSuggest", "pageId" to e.pageId, "relative" to e.relative, "source" to e.source)
                    is DeckEvent.Alert -> jsonOf("kind" to "alert", "message" to e.message, "state" to e.state, "level" to e.level)
                    is DeckEvent.ConfirmRequest -> jsonOf("kind" to "confirm", "confirmId" to e.confirmId, "message" to e.message)
                    DeckEvent.AmbientEnter -> jsonOf("kind" to "ambient")
                    is DeckEvent.Toast -> jsonOf("kind" to "toast", "message" to e.message)
                    is DeckEvent.PageRestore -> jsonOf("kind" to "pageRestore", "pageId" to e.pageId)
                })
            }
        }
        jobs += scope.launch { while (isActive) { delay(250); if (pendingTele.isNotEmpty()) { val batch = buildJsonObject { for (k in pendingTele.keys.toList()) pendingTele.remove(k)?.let { put(k, it) } }; emit("tele", batch) } } }
        jobs += scope.launch { while (isActive) { delay(2000); emit("rtt", jsonOf("median" to client.rtt.median(), "p95" to client.rtt.p95())) } }
    }

    fun stop() { jobs.forEach { it.cancel() }; jobs.clear(); client.telemetry.listener = null }

    @JavascriptInterface
    fun call(method: String, argsJson: String): String {
        val a = try { DeckJson.parseToJsonElement(argsJson).jsonArray } catch (_: Exception) { JsonArray(emptyList()) }
        fun s(i: Int) = a.getOrNull(i)?.jsonPrimitive?.contentOrNull
        fun b(i: Int) = a.getOrNull(i)?.jsonPrimitive?.booleanOrNull ?: false
        fun d(i: Int) = a.getOrNull(i)?.jsonPrimitive?.doubleOrNull
        return when (method) {
            "ready" -> jsonOf("link" to linkJson(), "profile" to profileJson(client.profile.value), "catalog" to catalogJson(), "appState" to client.appState.value,
                "media" to client.mediaState.value, "device" to deviceJson(), "prefs" to prefsJson(), "formFactor" to BuildConfig.FORM_FACTOR,
                "version" to BuildConfig.VERSION_NAME, "versionCode" to BuildConfig.VERSION_CODE,
                "bundle" to DeckJson.parseToJsonElement(BundleManager.state(app).toString()), "minNativeVersion" to BundleManager.minNativeVersion(app)).toString()
            "scanQr" -> { val id = "p" + seq.incrementAndGet(); web.post { host.requestQrScan { resolve(id, it) } }; jsonOf("pending" to id).toString() }
            "pair" -> async {
                val qr = QrPayload.parse(s(0) ?: "") ?: return@async jsonOf("ok" to false, "message" to Ui.t("TRAY Control Deck QR 코드가 아닙니다"))
                val r = client.pair(qr) { emit("pairStatus", jsonOf("text" to it)) }
                jsonOf("ok" to r.ok, "code" to r.code, "message" to r.message)
            }
            "pairManual" -> async {
                val r = client.pairManual(s(0) ?: "", d(1)?.toInt() ?: 43728, s(2) ?: "", s(3) ?: "") { emit("pairStatus", jsonOf("text" to it)) }
                jsonOf("ok" to r.ok, "code" to r.code, "message" to r.message)
            }
            "invoke" -> jsonOf("ok" to client.invoke(s(0) ?: "", s(1) ?: "tap", b(2))).toString()
            "cancel" -> { client.cancelRequest(s(0) ?: ""); "{}" }
            "control" -> {
                val values = (a.getOrNull(2) as? JsonObject)?.entries?.map { (k, v) -> k to (v.jsonPrimitive.doubleOrNull as Any?) }?.toTypedArray() ?: emptyArray()
                jsonOf("ok" to client.control(s(0) ?: "", s(1) ?: "move", *values)).toString()
            }
            "subscribe" -> { client.subscribe(a.getOrNull(0)?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }?.toSet() ?: emptySet(), b(1), b(2)); "{}" }
            "pageSelected" -> { client.pageSelected(s(0) ?: "", b(1)); "{}" }
            "setPinned" -> { client.setPinned(b(0)); "{}" }
            "answerConfirm" -> { client.answerConfirm(s(0) ?: "", b(1)); "{}" }
            "reportAmbient" -> { client.reportAmbient(s(0) ?: "exit"); "{}" }
            "retry" -> { client.retryNow(); client.start(); "{}" }
            "unpair" -> { client.unpair(); "{}" }
            "wake" -> async { jsonOf("text" to client.wake()) }
            "awaitOnline" -> async { jsonOf("online" to client.awaitOnline((d(0) ?: 120_000.0).toLong())) }
            "thumb" -> async { thumb(s(0) ?: "") }
            "diagnostics" -> async { Diagnostics.run(app) }
            // ── in-app update (native because the WebView cannot reach the network) ──
            "updateCheck" -> async {
                val http = client.publicHttpClient()
                withContext(Dispatchers.IO) { com.tray.controldeck.net.UpdateChecker.check(http, s(0) ?: com.tray.controldeck.net.UpdateChecker.MANIFEST_URL) }
            }
            "updateDownload" -> async {
                val http = client.publicHttpClient()
                val url = s(0) ?: return@async jsonOf("ok" to false, "error" to "url required")
                val sha = s(1) ?: return@async jsonOf("ok" to false, "error" to "sha256 required")
                val name = s(2) ?: "TRAY_Control_Deck.apk"
                var last = -1
                val r = withContext(Dispatchers.IO) {
                    com.tray.controldeck.net.UpdateChecker.download(app, http, url, sha, name) { pct ->
                        if (pct != last && pct % 2 == 0) { last = pct; emit("updateProgress", jsonOf("percent" to pct, "fileName" to name)) }
                    }
                }
                r
            }
            "updateInstall" -> async { com.tray.controldeck.net.UpdateChecker.install(app, s(0) ?: "") }
            "updateFromPc" -> async {
                val name = s(0) ?: return@async jsonOf("ok" to false, "error" to "file name required")
                val sha = s(1) ?: return@async jsonOf("ok" to false, "error" to "sha256 required")
                try {
                    val bytes = client.fetchPcUpdate(name, sha)
                    val dir = java.io.File(app.getExternalFilesDir(null), "updates").apply { mkdirs() }
                    val f = java.io.File(dir, "pc-" + name.replace(Regex("[^A-Za-z0-9._-]"), "_"))
                    f.writeBytes(bytes)
                    jsonOf("ok" to true, "path" to f.absolutePath, "bytes" to bytes.size, "sha256" to sha, "verified" to true)
                } catch (e: Exception) { jsonOf("ok" to false, "error" to (e.message ?: e.javaClass.simpleName)) }
            }
            "openUrl" -> {
                val u = s(0) ?: ""
                if (u.startsWith("https://")) { app.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(u)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)); "{}" } else "{}"
            }
            "info" -> info().toString()
            "setPref" -> { setPref(s(0) ?: "", a.getOrNull(1)); "{}" }
            "haptic" -> {
                val kind = s(0) ?: "tap"
                val intensity = d(1) ?: -1.0
                web.post { Haptics.play(app, web, kind, intensity) }
                "{}"
            }
            // ── v2.0.0 live surfaces (foreground, clipboard, mixer, screen, pointer, quick actions, WOL address) ──
            "fgWatch" -> async { client.foregroundNow() }
            "activeWindow" -> (client.foreground.value?.let { f -> jsonOf("ok" to true, "process" to f.process, "title" to f.title, "pid" to f.pid, "at" to f.at) }
                ?: jsonOf("ok" to false, "message" to Ui.t("아직 PC의 활성 창을 받지 못했습니다"))).toString()
            "pointer" -> { client.pointer(s(0) ?: "", d(1) ?: 0.0, d(2) ?: 0.0); "{}" }
            "keyText" -> { client.keyText(s(0) ?: ""); "{}" }
            "keyHotkey" -> {
                val keys = (a.getOrNull(0) as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull } ?: emptyList()
                client.keyHotkey(keys); "{}"
            }
            "quick" -> async { client.quick(s(0) ?: "", a.getOrNull(1) as? JsonObject ?: JsonObject(emptyMap())) }
            "clipGet" -> async {
                val r = client.clipGet(s(0) ?: "text")
                if (r.bool("ok") == true) r.str("text")?.let { copyToDevice(it) }
                r
            }
            "clipSet" -> async { client.clipSet(s(0) ?: "") }
            "clipImageSet" -> async { client.clipImageSet(s(0) ?: "") }
            "mixerList" -> async { client.mixerList() }
            "mixerSet" -> async { client.mixerSet(s(0) ?: "", d(1), a.getOrNull(2)?.jsonPrimitive?.booleanOrNull) }
            "screenSub" -> {
                val ok = client.screenSubscribe(d(0)?.toInt() ?: 10, d(1)?.toInt() ?: 60, d(2)?.toInt() ?: 960)
                jsonOf("ok" to ok, "message" to (if (ok) null else Ui.t("PC에 연결되어 있지 않습니다"))).toString()
            }
            "screenUnsub" -> { client.screenUnsubscribe(); "{}" }
            "screenPause" -> { client.screenPause(b(0)); "{}" }
            "wolInfo" -> (client.wolInfo()?.let { w -> jsonOf("ok" to true, "mac" to w.mac, "broadcast" to w.broadcast, "ip" to w.ip, "adapter" to w.adapter, "port" to w.port) }
                ?: jsonOf("ok" to false, "message" to Ui.t("저장된 MAC 주소가 없습니다"))).toString()
            "wolSet" -> async { client.wolSet(s(0) ?: "", s(1)) }
            // ── v1.6.0: OTA full-source bundle (UI·테마·언어팩·프리셋·동작 카탈로그) ──
            "bundleState" -> BundleManager.state(app).toString()
            "bundleCheck" -> async {
                val o = BundleManager.check(client.publicHttpClient(), activeVersion = BundleManager.activeVersion(app))
                DeckJson.parseToJsonElement(o.toString())
            }
            "bundleApply" -> async {
                val offer = BundleManager.check(client.publicHttpClient(), activeVersion = BundleManager.activeVersion(app))
                if (!offer.optBoolean("available")) return@async DeckJson.parseToJsonElement(JSONObject().put("ok", false).put("error", offer.optString("error", "no bundle offered")).put("offer", offer).toString())
                var last = -1
                val r = BundleManager.apply(app, client.publicHttpClient(), offer) { pct ->
                    if (pct != last) { last = pct; emit("bundleProgress", jsonOf("percent" to pct, "version" to offer.optString("version"))) }
                }
                DeckJson.parseToJsonElement(r.toString())
            }
            "bundleRollback" -> {
                val ok = BundleManager.rollback(app, "user")
                DeckJson.parseToJsonElement(JSONObject().put("ok", ok).put("state", BundleManager.state(app)).toString()).toString()
            }
            "bundleHealthy" -> {
                val ok = BundleManager.markHealthy(app, s(0))
                jsonOf("ok" to ok, "version" to (BundleManager.activeVersion(app) ?: "")).toString()
            }
            // ── v1.6.0: the PIN/biometric gate in front of a dangerous button ──
            "bioStatus" -> BiometricGate.status(app).toString()
            "bioPrompt" -> {
                val id = "p" + seq.incrementAndGet()
                web.post { host.requestBiometric(s(1) ?: "", s(2) ?: "") { resolve(id, it) } }
                jsonOf("pending" to id).toString()
            }
            // ── v1.6.0: in-app deck editor, backup / restore, presets ──
            "profileEdit" -> async {
                val profJson = a.getOrNull(0) as? JsonObject ?: return@async jsonOf("ok" to false, "error" to "profile required")
                val base = d(1)?.toLong() ?: -1L
                val note = s(2) ?: ""
                suspendCancellableCoroutine { cont ->
                    client.editProfile(profJson, base, note) { r -> if (cont.isActive) cont.resume(r) }
                }
            }
            "deckRestore" -> async {
                val profJson = a.getOrNull(0) as? JsonObject ?: return@async jsonOf("ok" to false, "error" to "profile required")
                suspendCancellableCoroutine { cont ->
                    client.restoreDeck(profJson, s(1) ?: "imported") { r -> if (cont.isActive) cont.resume(r) }
                }
            }
            "presetsList" -> async { PresetClient.list(app, client.publicHttpClient(), b(0)) }
            "presetImport" -> async {
                val id = s(0) ?: return@async jsonOf("ok" to false, "error" to "id required")
                val preset = PresetClient.find(app, id) ?: return@async jsonOf("ok" to false, "error" to "preset not found")
                val body = DeckJson.parseToJsonElement(preset.toString()) as? JsonObject ?: return@async jsonOf("ok" to false, "error" to "preset is invalid")
                suspendCancellableCoroutine { cont ->
                    client.importPreset(id, body) { r -> if (cont.isActive) cont.resume(r) }
                }
            }
            "backupSave" -> {
                val text = s(0) ?: return """{"ok":false,"error":"text required"}"""
                if (text.length > 24 * 1024 * 1024) return """{"ok":false,"error":"backup is too large"}"""
                backupSave(text, s(1) ?: "tray-deck-backup.json")
            }
            "fxMic" -> {
                val r = MicFx.set(app, scope, b(0)) { frame -> emit("fxAudio", frame) }
                r.toString()
            }
            "micStatus" -> MicFx.status(app).toString()
            "micPermission" -> {
                val id = "p" + seq.incrementAndGet()
                web.post { host.requestMicPermission { ok -> resolve(id, jsonOf("ok" to ok)) } }
                jsonOf("pending" to id).toString()
            }
            "backupOpen" -> {
                val id = "p" + seq.incrementAndGet()
                web.post { host.requestDocument { resolve(id, it) } }
                jsonOf("pending" to id).toString()
            }
            "setScreen" -> { val active = b(0); val br = d(1)?.toFloat() ?: -1f; web.post { host.setAmbientScreen(active, br) }; "{}" }
            "setBackState" -> { val open = b(0); web.post { host.setOverlayOpen(open) }; "{}" }
            else -> jsonOf("ok" to false, "message" to "unknown method").toString()
        }
    }

    /**
     * Saves a deck backup the page produced. The file lives in the app's own folder and is also handed to the share
     * sheet so the user can put it in Drive / Files — the app itself never uploads anything.
     */
    private fun backupSave(text: String, name: String): String {
        val safe = name.replace(Regex("[^A-Za-z0-9._-]"), "_").ifEmpty { "tray-deck-backup.json" }
        return try {
            val dir = java.io.File(app.getExternalFilesDir(null), "backups").apply { mkdirs() }
            val f = java.io.File(dir, safe)
            f.writeText(text)
            val uri = androidx.core.content.FileProvider.getUriForFile(app, "${BuildConfig.APPLICATION_ID}.fileprovider", f)
            val send = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                type = "application/json"
                putExtra(android.content.Intent.EXTRA_STREAM, uri)
                addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            app.startActivity(android.content.Intent.createChooser(send, Ui.t("조작대 백업 저장")).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            jsonOf("ok" to true, "path" to f.absolutePath, "bytes" to text.length, "name" to safe).toString()
        } catch (e: Exception) {
            jsonOf("ok" to false, "error" to (e.message ?: e.javaClass.simpleName)).toString()
        }
    }

    /** Text received from the PC also lands on the tablet's own clipboard so it can be pasted into other apps. */
    private fun copyToDevice(text: String) {
        if (text.isEmpty()) return
        web.post {
            try {
                val cm = app.getSystemService(android.content.ClipboardManager::class.java)
                cm?.setPrimaryClip(android.content.ClipData.newPlainText("TRAY Control Deck", text.take(200_000)))
            } catch (_: Exception) { }
        }
    }

    private fun setPref(key: String, v: JsonElement?) {        val p = v as? JsonPrimitive
        with(app.prefs) {
            when (key) {
                "keepOn" -> { keepScreenOn = p?.contentOrNull ?: "charging"; web.post { host.applyKeepOn() } }
                "loopPages" -> loopPages = p?.booleanOrNull
                "reduceMotion" -> reduceMotion = p?.booleanOrNull ?: false
                "showRtt" -> showRtt = p?.booleanOrNull ?: true
                "ambientSec" -> ambientOverrideSec = p?.intOrNull ?: -1
                "pinned" -> pinned = p?.booleanOrNull ?: false
                "lastPage" -> lastPage = p?.contentOrNull
                "haptics" -> haptics = p?.booleanOrNull ?: true
                "hapticStrength" -> hapticStrength = p?.doubleOrNull?.toFloat() ?: 0.8f
                "gfx" -> gfx = p?.contentOrNull?.takeIf { it in setOf("auto", "max", "balanced", "saver") } ?: "auto"
                "perf" -> perf = p?.contentOrNull?.takeIf { it in setOf("auto", "quality", "eco") } ?: "auto"
                "mic" -> { mic = p?.booleanOrNull ?: false; if (!mic) MicFx.stop() }
            }
        }
    }

    private suspend fun thumb(hash: String): JsonObject = withContext(Dispatchers.IO) {
        val req = client.thumbRequest(hash) ?: return@withContext jsonOf("ok" to false)
        val http = client.httpClient() ?: return@withContext jsonOf("ok" to false)
        http.newCall(req).execute().use { r ->
            val bytes = r.body?.bytes() ?: return@withContext jsonOf("ok" to false)
            if (!r.isSuccessful || bytes.size > 2_000_000) return@withContext jsonOf("ok" to false)
            val mime = if (bytes.size > 2 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte()) "image/jpeg" else "image/png"
            jsonOf("ok" to true, "dataUrl" to "data:$mime;base64," + Base64.getEncoder().encodeToString(bytes))
        }
    }

    private fun info(): JsonObject {
        val h = client.creds.load()
        val dm = android.content.res.Resources.getSystem().displayMetrics
        val hz = app.getSystemService(android.hardware.display.DisplayManager::class.java)?.getDisplay(android.view.Display.DEFAULT_DISPLAY)?.refreshRate
        return jsonOf(
            "hostName" to h?.hostName, "addresses" to h?.let { (listOfNotNull(it.lastAddress) + it.addresses).distinct().joinToString() + " : ${it.port}" },
            "fingerprint" to h?.let { Crockford.fingerprintFromPin(it.spkiPin) }, "wol" to h?.wol?.let { "${it.mac} (${it.adapter ?: "-"}) → ${it.broadcast ?: "255.255.255.255"}" },
            "app" to BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ") · " + (if (BuildConfig.FORM_FACTOR == "phone") Ui.t("폰 전용") else Ui.t("태블릿")) + " · " + Ui.t("프로토콜 v1"), "device" to "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
            "display" to "${dm.widthPixels}×${dm.heightPixels} · ${dm.densityDpi}dpi · ${hz?.let { "%.0f".format(it) } ?: "?"}Hz " + Ui.t("(시스템 보고값)"),
            "cache" to Ui.f("{p0} MiB 사용 · 여유 {p1} MiB", "p0" to client.assets.usedBytes() / 1048576, "p1" to client.assets.freeBytes() / 1048576),
        )
    }

    companion object {
        @SuppressLint("SetJavaScriptEnabled")
        fun configure(web: WebView) {
            with(web.settings) {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mediaPlaybackRequiresUserGesture = false // muted looping tiles autoplay
                setSupportZoom(false); builtInZoomControls = false; displayZoomControls = false
                textZoom = 100
                cacheMode = WebSettings.LOAD_NO_CACHE
                setGeolocationEnabled(false)
                offscreenPreRaster = true
            }
            web.isVerticalScrollBarEnabled = false; web.isHorizontalScrollBarEnabled = false
            web.overScrollMode = WebView.OVER_SCROLL_NEVER
            web.setBackgroundColor(0xFF070A12.toInt())
            if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        }
    }
}

/** Ordered connection diagnosis (spec §20.3-H): network → same LAN → TCP port → TLS pin → auth. */
object Diagnostics {
    suspend fun run(app: DeckApp): JsonObject = withContext(Dispatchers.IO) {
        val client = app.client
        val rows = mutableListOf<Pair<String, String>>()
        val ifaces = java.net.NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }
        val mine = ifaces.flatMap { i -> i.interfaceAddresses.filter { it.address is java.net.Inet4Address }.map { "${i.name} ${it.address.hostAddress}/${it.networkPrefixLength}" } }
        rows += Ui.t("1. 태블릿 네트워크") to (if (mine.isEmpty()) Ui.t("✕ Wi‑Fi 주소 없음 — Wi‑Fi에 연결해 주세요") else "✓ " + mine.joinToString())
        val h = client.creds.load()
        if (h == null) rows += Ui.t("2. 페어링") to Ui.t("✕ 페어링된 PC 없음")
        else {
            val cands = (listOfNotNull(h.lastAddress) + h.addresses).distinct()
            rows += Ui.t("2. PC 주소 후보") to (cands.joinToString() + " : ${h.port}")
            val prefixes = ifaces.flatMap { i -> i.interfaceAddresses.filter { it.address is java.net.Inet4Address }.map { it.address.hostAddress!!.substringBeforeLast('.') } }
            rows += Ui.t("3. 같은 LAN") to (if (cands.any { c -> prefixes.any { c.startsWith(it) } }) Ui.t("✓ 같은 서브넷(/24 기준)") else Ui.t("△ 서브넷이 다릅니다 — 게스트 Wi‑Fi/다른 공유기일 수 있음"))
            var ok: String? = null
            for (c in cands) {
                val t0 = System.nanoTime()
                try { java.net.Socket().use { it.connect(java.net.InetSocketAddress(c, h.port), 2500) }; ok = c; rows += "4. TCP $c:${h.port}" to Ui.t("✓ 열림 (%.0f ms)").format((System.nanoTime() - t0) / 1e6); break }
                catch (e: Exception) { rows += "4. TCP $c:${h.port}" to Ui.f("✕ {p0} — PC 엔진 실행, Windows 방화벽(개인 네트워크 허용), AP 격리 확인", "p0" to e.javaClass.simpleName) }
            }
            if (ok == null) {
                val found = try { com.tray.controldeck.NsdDiscovery(app).discover(h.hostId, 4000) } catch (_: Exception) { emptyList() }
                rows += Ui.t("5. mDNS 검색") to (if (found.isEmpty()) Ui.t("✕ 찾지 못함 (멀티캐스트 차단/AP 격리 가능)") else Ui.f("✓ 발견: {p0} — 자동으로 새 주소를 사용합니다", "p0" to found.joinToString()))
            } else try {
                val tm = com.tray.controldeck.net.PinnedTrustManager(h.spkiPin)
                com.tray.controldeck.net.PinnedTrustManager.client(tm).newCall(okhttp3.Request.Builder().url("https://$ok:${h.port}/v1/capabilities").build()).execute().use { r ->
                    rows += Ui.t("5. TLS 키 확인") to (if (r.isSuccessful) Ui.t("✓ 저장된 PC 보안 키와 일치") else "✕ HTTP ${r.code}")
                }
            } catch (e: Exception) { rows += Ui.t("5. TLS 키 확인") to (if (e.cause is com.tray.controldeck.net.HostKeyMismatchException || e.message?.contains("HOST_KEY") == true) Ui.t("✕ PC 보안 키가 다릅니다 — 재페어링 필요 (경고를 무시하지 마세요)") else "✕ ${e.javaClass.simpleName}") }
        }
        val st = client.state.value; val err = client.error.value
        rows += Ui.t("6. 인증/세션") to (st.label() + (err?.let { " — ${it.code}: ${it.message}" } ?: ""))
        rows += "RTT" to (client.rtt.median()?.let { Ui.t("median %.0f ms · p95 %.0f ms (%d 샘플, 응용 계층 ping)").format(it, client.rtt.p95(), client.rtt.count()) } ?: Ui.t("측정 없음"))
        jsonOf("rows" to JsonArray(rows.map { (a, b) -> JsonArray(listOf(JsonPrimitive(a), JsonPrimitive(b))) }), "logs" to JsonArray(app.logLines.toList().takeLast(40).map { JsonPrimitive(it) }))
    }
}

@Suppress("unused") private val unusedLinkState = LinkState.ONLINE
