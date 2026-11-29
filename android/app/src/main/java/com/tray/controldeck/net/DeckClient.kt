package com.tray.controldeck.net

import com.tray.controldeck.data.AssetCache
import com.tray.controldeck.data.CredentialStore
import com.tray.controldeck.data.HostRecord
import com.tray.controldeck.data.ProfileCache
import com.tray.controldeck.data.WolInfo
import com.tray.controldeck.data.assetHashes
import com.tray.controldeck.protocol.Backoff
import com.tray.controldeck.protocol.DeckJson
import com.tray.controldeck.protocol.EnvelopeCodec
import com.tray.controldeck.protocol.ErrorText
import com.tray.controldeck.protocol.Profile
import com.tray.controldeck.protocol.QrPayload
import com.tray.controldeck.protocol.RttStats
import com.tray.controldeck.protocol.Wol
import com.tray.controldeck.protocol.bool
import com.tray.controldeck.protocol.jsonOf
import com.tray.controldeck.protocol.long
import com.tray.controldeck.protocol.num
import com.tray.controldeck.protocol.obj
import com.tray.controldeck.protocol.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.SSLHandshakeException
import com.tray.controldeck.protocol.Ui

enum class LinkState(val ko: String, val canControl: Boolean = false) {
    UNPAIRED(Ui.t("페어링 필요")), DISCOVERING(Ui.t("PC 찾는 중")), CONNECTING(Ui.t("연결 중")), AUTHENTICATING(Ui.t("인증 중")),
    SYNCING(Ui.t("동기화 중"), true), ONLINE(Ui.t("연결됨"), true), DEGRADED(Ui.t("연결 불안정"), true), RECONNECTING(Ui.t("재연결 중")), OFFLINE(Ui.t("오프라인")),
    REVOKED(Ui.t("연결 해제됨")), VERSION_MISMATCH(Ui.t("버전 불일치")), PERMISSION_DENIED(Ui.t("권한 필요")), HOST_KEY_CHANGED(Ui.t("보안 키 변경됨"))
}

/** Status labels in the app's languages; the deck UI draws its own, diagnostics and notifications use these. */
private val LINK_LABELS: Map<String, Map<String, String>> = mapOf(
    "UNPAIRED" to mapOf("ko" to Ui.t("페어링 필요"), "en" to "Pairing required", "ja" to "ペアリングが必要", "zh-CN" to "需要配对"),
    "DISCOVERING" to mapOf("ko" to Ui.t("PC 찾는 중"), "en" to "Looking for the PC", "ja" to "PC を検索中", "zh-CN" to "正在查找电脑"),
    "CONNECTING" to mapOf("ko" to Ui.t("연결 중"), "en" to "Connecting", "ja" to "接続中", "zh-CN" to "正在连接"),
    "AUTHENTICATING" to mapOf("ko" to Ui.t("인증 중"), "en" to "Authenticating", "ja" to "認証中", "zh-CN" to "正在认证"),
    "SYNCING" to mapOf("ko" to Ui.t("동기화 중"), "en" to "Syncing", "ja" to "同期中", "zh-CN" to "正在同步"),
    "ONLINE" to mapOf("ko" to Ui.t("연결됨"), "en" to "Connected", "ja" to "接続中", "zh-CN" to "已连接"),
    "DEGRADED" to mapOf("ko" to Ui.t("연결 불안정"), "en" to "Connection unstable", "ja" to "接続不安定", "zh-CN" to "连接不稳定"),
    "RECONNECTING" to mapOf("ko" to Ui.t("재연결 중"), "en" to "Reconnecting", "ja" to "再接続中", "zh-CN" to "正在重新连接"),
    "OFFLINE" to mapOf("ko" to Ui.t("오프라인"), "en" to "Offline", "ja" to "オフライン", "zh-CN" to "离线"),
    "REVOKED" to mapOf("ko" to Ui.t("연결 해제됨"), "en" to "Unpaired", "ja" to "接続解除", "zh-CN" to "已解除连接"),
    "VERSION_MISMATCH" to mapOf("ko" to Ui.t("버전 불일치"), "en" to "Version mismatch", "ja" to "バージョン不一致", "zh-CN" to "版本不匹配"),
    "PERMISSION_DENIED" to mapOf("ko" to Ui.t("권한 필요"), "en" to "Permission required", "ja" to "権限が必要", "zh-CN" to "需要权限"),
    "HOST_KEY_CHANGED" to mapOf("ko" to Ui.t("보안 키 변경됨"), "en" to "Security key changed", "ja" to "セキュリティキー変更", "zh-CN" to "安全密钥已变更"),
)
fun LinkState.label(lang: String = com.tray.controldeck.protocol.ErrorText.lang()): String =
    LINK_LABELS[name]?.get(lang) ?: LINK_LABELS[name]?.get("en") ?: ko

data class LinkError(val code: String, val message: String, val hint: String? = null)
data class SyncProgress(val phase: String, val received: Long, val total: Long)

enum class RunState { NORMAL, PENDING, RUNNING, SUCCESS, FAILED, UNKNOWN }
data class TileRun(val state: RunState, val message: String? = null, val code: String? = null, val atMs: Long = System.currentTimeMillis(), val progress: JsonObject? = null)

sealed interface DeckEvent {
    data class PageSuggest(val pageId: String?, val relative: String?, val source: String) : DeckEvent
    data class PageRestore(val pageId: String) : DeckEvent
    data class Alert(val message: String, val level: String, val state: String?) : DeckEvent
    data class ConfirmRequest(val confirmId: String, val message: String) : DeckEvent
    data object AmbientEnter : DeckEvent
    data class Toast(val message: String) : DeckEvent
}

data class DeviceInfo(val name: String, val model: String)
data class PairResult(val ok: Boolean, val code: String? = null, val message: String? = null)

/** Address source besides stored addresses (Android NSD). Returns candidate IPs for the given hostId. */
fun interface AddressDiscovery { suspend fun discover(hostId: String, timeoutMs: Long): List<String> }

class DeckClient(
    val creds: CredentialStore,
    val profiles: ProfileCache,
    val assets: AssetCache,
    private val scope: CoroutineScope,
    private val device: DeviceInfo,
    private val discovery: AddressDiscovery = AddressDiscovery { _, _ -> emptyList() },
    private val log: (String) -> Unit = {},
) {
    val telemetry = TelemetryStore()
    private val _state = MutableStateFlow(if (creds.load() == null) LinkState.UNPAIRED else LinkState.OFFLINE)
    val state: StateFlow<LinkState> = _state.asStateFlow()
    private val _error = MutableStateFlow<LinkError?>(null)
    val error: StateFlow<LinkError?> = _error.asStateFlow()
    private val _profile = MutableStateFlow(profiles.load())
    val profile: StateFlow<Profile?> = _profile.asStateFlow()
    private val _sync = MutableStateFlow<SyncProgress?>(null)
    val sync: StateFlow<SyncProgress?> = _sync.asStateFlow()
    val appState = MutableStateFlow<JsonObject?>(null)
    val mediaState = MutableStateFlow<JsonObject?>(null)
    val spectrum = MutableStateFlow<FloatArray?>(null)
    /** Non-null when the connected PC has a newer APK cached for this app (update.offer). */
    val pcUpdate = MutableStateFlow<JsonObject?>(null)
    val automation = MutableStateFlow<JsonObject?>(null)
    val controlReadback = MutableStateFlow<Map<String, Double>>(emptyMap())
    val tileRuns = MutableStateFlow<Map<String, TileRun>>(emptyMap())
    private val _events = MutableSharedFlow<DeckEvent>(extraBufferCapacity = 32)
    val events: SharedFlow<DeckEvent> = _events
    val rtt = RttStats()
    val hostName = MutableStateFlow(creds.load()?.hostName)
    @Volatile var connectedAddress: String? = null; private set
    @Volatile var reconnects = 0; private set
    @Volatile var lastSyncAt: Long = profiles.loadMeta()?.appliedAt ?: 0; private set
    @Volatile var httpToken: String? = null; private set
    @Volatile var remotePaused = false; private set

    private var http: OkHttpClient? = null
    private var ws: WebSocket? = null
    private var loopJob: Job? = null
    private val kick = Channel<Unit>(Channel.CONFLATED)
    private val seq = AtomicLong()
    private var sessionId: String? = null
    private val pendingRequests = ConcurrentHashMap<String, String>() // requestId → tileId
    private val controlSeq = ConcurrentHashMap<String, AtomicLong>()
    @Volatile private var subscription: Triple<Set<String>, Boolean, Boolean> = Triple(emptySet(), false, false)
    @Volatile private var deviceState: JsonObject? = null
    @Volatile private var lastInbound = System.currentTimeMillis()
    private val backoff = Backoff()
    @Volatile private var stopped = true

    // ───────────── pairing ─────────────

    /** Claim the QR's one-time nonce over the pinned TLS channel, then wait for approval on the PC (up to 3 min). */
    suspend fun pair(qr: QrPayload, onStatus: (String) -> Unit = {}): PairResult = withContext(Dispatchers.IO) {
        val tm = PinnedTrustManager(qr.spkiSha256)
        val client = PinnedTrustManager.client(tm)
        val deviceId = creds.load()?.deviceId ?: UUID.randomUUID().toString()
        var lastErr = PairResult(false, "NETWORK_UNREACHABLE", ErrorText.of("NETWORK_UNREACHABLE"))
        for (addr in qr.addresses.ifEmpty { listOf() }) {
            onStatus(Ui.f("{p0} 에 연결 중…", "p0" to addr))
            val r = claimAndWait(client, addr, qr.port, jsonOf("pairingId" to qr.pairingId, "nonce" to qr.nonce, "deviceId" to deviceId, "deviceName" to device.name, "model" to device.model), qr.spkiSha256, deviceId, onStatus)
            if (r.ok || r.code != "NETWORK_UNREACHABLE") return@withContext r
            lastErr = r
        }
        lastErr
    }

    /** Camera-less flow: address + port + host key fingerprint (shown in Studio) + one-time code. Never IP alone. */
    suspend fun pairManual(address: String, port: Int, fingerprint: String, code: String, onStatus: (String) -> Unit = {}): PairResult = withContext(Dispatchers.IO) {
        val tm = PinnedTrustManager(null, fingerprint)
        val client = PinnedTrustManager.client(tm)
        try { client.newCall(Request.Builder().url("https://$address:$port/v1/capabilities").build()).execute().use { } }
        catch (e: Exception) { return@withContext classify(e) }
        val pin = tm.observedPin ?: return@withContext PairResult(false, "HOST_KEY_CHANGED", Ui.t("보안 지문이 일치하지 않습니다"))
        val pinned = PinnedTrustManager.client(PinnedTrustManager(pin))
        val deviceId = creds.load()?.deviceId ?: UUID.randomUUID().toString()
        claimAndWait(pinned, address, port, jsonOf("shortCode" to code, "deviceId" to deviceId, "deviceName" to device.name, "model" to device.model), pin, deviceId, onStatus)
    }

    private suspend fun claimAndWait(client: OkHttpClient, addr: String, port: Int, claimBody: JsonObject, pin: String, deviceId: String, onStatus: (String) -> Unit): PairResult {
        val base = "https://$addr:$port"
        val claim = try { postJson(client, "$base/v1/pair/claim", claimBody) } catch (e: Exception) { return classify(e) }
        if (claim.str("status") != "PENDING") return PairResult(false, claim.str("code"), claim.str("message") ?: ErrorText.of(claim.str("code")))
        val claimId = claim.str("claimId")!!; val secret = claim.str("claimSecret")!!
        val hostId = claim.str("hostId") ?: ""; val hostName = claim.str("hostName") ?: "PC"
        onStatus(Ui.f("PC 화면에서 '{p0}' 연결 요청을 승인해 주세요", "p0" to hostName))
        val deadline = System.currentTimeMillis() + 180_000
        while (System.currentTimeMillis() < deadline) {
            delay(1000)
            val st = try { postJson(client, "$base/v1/pair/status", jsonOf("claimId" to claimId, "claimSecret" to secret)) } catch (e: Exception) { continue }
            when (st.str("status")) {
                "APPROVED" -> {
                    val token = st.str("deviceToken") ?: return PairResult(false, "PAIRING_INVALID", Ui.t("토큰 없음"))
                    val wol = st.obj("wol")?.let { w -> w.str("mac")?.let { WolInfo(it, w.str("broadcast"), w.str("ip"), w.str("adapter"), w.long("port")?.toInt() ?: 9) } }
                    profiles.clear()
                    _profile.value = null
                    creds.save(HostRecord(hostId, hostName, listOf(addr), port, pin, st.str("deviceId") ?: deviceId, creds.seal(token), wol, lastAddress = addr))
                    hostName.also { this.hostName.value = it }
                    _state.value = LinkState.OFFLINE; _error.value = null
                    start()
                    return PairResult(true)
                }
                "DENIED" -> return PairResult(false, "PAIRING_DENIED", ErrorText.of("PAIRING_DENIED"))
                "UNKNOWN", "EXPIRED" -> return PairResult(false, "PAIRING_EXPIRED", ErrorText.of("PAIRING_EXPIRED"))
            }
        }
        return PairResult(false, "PAIRING_EXPIRED", Ui.t("승인 대기 시간이 초과되었습니다"))
    }

    private fun postJson(client: OkHttpClient, url: String, body: JsonObject): JsonObject =
        client.newCall(Request.Builder().url(url).post(body.toString().toRequestBody("application/json".toMediaType())).build()).execute().use { r ->
            DeckJson.parseToJsonElement(r.body?.string() ?: "{}").jsonObject
        }

    private fun classify(e: Exception): PairResult = when {
        e is SSLHandshakeException && (e.cause is HostKeyMismatchException || e.message?.contains("HOST_KEY_CHANGED") == true) -> PairResult(false, "HOST_KEY_CHANGED", ErrorText.of("HOST_KEY_CHANGED"))
        else -> PairResult(false, "NETWORK_UNREACHABLE", ErrorText.of("NETWORK_UNREACHABLE") + " (${e.javaClass.simpleName})")
    }

    fun unpair() {
        stop()
        creds.clear(); profiles.clear(); _profile.value = null
        _state.value = LinkState.UNPAIRED
    }

    // ───────────── connection loop ─────────────

    fun start() {
        if (creds.load() == null) { _state.value = LinkState.UNPAIRED; return }
        if (loopJob?.isActive == true) { kick.trySend(Unit); return }
        stopped = false
        loopJob = scope.launch(Dispatchers.IO) { runLoop() }
    }

    fun stop() {
        stopped = true
        loopJob?.cancel(); loopJob = null
        ws?.close(1000, "bye"); ws = null
        if (_state.value.canControl) _state.value = LinkState.OFFLINE
    }

    /** Network-available callback / user retry: skip the remaining backoff. */
    fun retryNow() { backoff.reset(); kick.trySend(Unit) }

    private suspend fun runLoop() {
        while (scope.isActive && !stopped) {
            val rec = creds.load() ?: run { _state.value = LinkState.UNPAIRED; return }
            val token = creds.token(rec) ?: run { fail(LinkState.PERMISSION_DENIED, "AUTH_REQUIRED", Ui.t("저장된 인증 정보를 읽을 수 없습니다 (Keystore)")); return }
            _state.value = if (backoff.attempt == 0) LinkState.CONNECTING else LinkState.RECONNECTING
            val client = PinnedTrustManager.client(PinnedTrustManager(rec.spkiPin))
            http = client
            var candidates = (listOfNotNull(rec.lastAddress) + rec.addresses).distinct()
            var outcome = trySession(client, rec, token, candidates)
            if (outcome == Outcome.UNREACHABLE) {
                _state.value = LinkState.DISCOVERING
                val found = try { discovery.discover(rec.hostId, 4000) } catch (_: Exception) { emptyList() }
                val extra = found.filter { it !in candidates }
                if (extra.isNotEmpty()) { candidates = extra; outcome = trySession(client, rec, token, candidates) }
            }
            when (outcome) {
                Outcome.TERMINAL -> return
                Outcome.ENDED -> { reconnects++; backoff.reset() }
                Outcome.UNREACHABLE -> if (_error.value?.code != "HOST_KEY_CHANGED") _error.value = LinkError("NETWORK_UNREACHABLE", ErrorText.of("NETWORK_UNREACHABLE"))
            }
            if (_state.value !in setOf(LinkState.REVOKED, LinkState.HOST_KEY_CHANGED, LinkState.VERSION_MISMATCH)) _state.value = LinkState.OFFLINE
            val wait = backoff.next()
            withTimeoutOrNull(wait) { kick.receive() }
        }
    }

    private enum class Outcome { TERMINAL, ENDED, UNREACHABLE }

    private suspend fun trySession(client: OkHttpClient, rec: HostRecord, token: String, addrs: List<String>): Outcome {
        for (addr in addrs) {
            val r = session(client, rec, token, addr)
            if (r != Outcome.UNREACHABLE) return r
            if (stopped) return Outcome.TERMINAL
        }
        return Outcome.UNREACHABLE
    }

    private sealed interface WsMsg { data class Text(val t: String) : WsMsg; data class Closed(val code: Int, val reason: String) : WsMsg; data class Failed(val e: Throwable) : WsMsg; data object Open : WsMsg }

    private suspend fun session(client: OkHttpClient, rec: HostRecord, token: String, addr: String): Outcome {
        val inbox = Channel<WsMsg>(Channel.UNLIMITED)
        val req = Request.Builder().url("wss://$addr:${rec.port}/v1/ws").build()
        val socket = client.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { inbox.trySend(WsMsg.Open) }
            override fun onMessage(webSocket: WebSocket, text: String) { inbox.trySend(WsMsg.Text(text)) }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); inbox.trySend(WsMsg.Closed(code, reason)) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { inbox.trySend(WsMsg.Closed(code, reason)) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { inbox.trySend(WsMsg.Failed(t)) }
        })
        val first = withTimeoutOrNull(5000) { inbox.receive() }
        if (first !is WsMsg.Open) {
            socket.cancel()
            if (first is WsMsg.Failed && (first.e is SSLHandshakeException || first.e.cause is HostKeyMismatchException) && isPinFailure(first.e)) {
                fail(LinkState.HOST_KEY_CHANGED, "HOST_KEY_CHANGED", ErrorText.of("HOST_KEY_CHANGED")); return Outcome.TERMINAL
            }
            log("connect $addr failed: ${(first as? WsMsg.Failed)?.e?.javaClass?.simpleName ?: "timeout"}")
            return Outcome.UNREACHABLE
        }
        ws = socket
        connectedAddress = addr
        _state.value = LinkState.AUTHENTICATING
        sendRaw("hello", jsonOf("protocolVersions" to listOf(1), "deviceId" to rec.deviceId, "appVersion" to com.tray.controldeck.BuildConfig.VERSION_NAME,
            "packageId" to com.tray.controldeck.BuildConfig.APPLICATION_ID, "model" to device.model))
        lastInbound = System.currentTimeMillis()
        val hb = scope.launch(Dispatchers.IO) { heartbeat() }
        try {
            while (true) {
                val m = withTimeoutOrNull(1000) { inbox.receive() }
                if (m == null) {
                    if (System.currentTimeMillis() - lastInbound > 16_000) { log("heartbeat lost"); socket.cancel(); return Outcome.ENDED }
                    continue
                }
                when (m) {
                    is WsMsg.Text -> {
                        lastInbound = System.currentTimeMillis()
                        val env = EnvelopeCodec.parse(m.t) ?: continue
                        val r = handle(env.type, env.body, rec, token)
                        if (r != null) return r
                    }
                    is WsMsg.Closed -> return if (_state.value in setOf(LinkState.REVOKED, LinkState.VERSION_MISMATCH, LinkState.HOST_KEY_CHANGED)) Outcome.TERMINAL else Outcome.ENDED
                    is WsMsg.Failed -> return if (_state.value in setOf(LinkState.REVOKED, LinkState.VERSION_MISMATCH)) Outcome.TERMINAL else Outcome.ENDED
                    WsMsg.Open -> {}
                }
            }
        } catch (e: CancellationException) { socket.close(1000, "bye"); throw e }
        finally {
            hb.cancel()
            ws = null; connectedAddress = null; httpToken = null; sessionId = null
            failPending()
            if (_state.value.canControl) _state.value = LinkState.OFFLINE
        }
    }

    private fun isPinFailure(t: Throwable): Boolean {
        var c: Throwable? = t
        while (c != null) { if (c is HostKeyMismatchException || c.message?.contains("HOST_KEY_CHANGED") == true) return true; c = c.cause }
        return false
    }

    private fun fail(s: LinkState, code: String, msg: String) { _error.value = LinkError(code, msg); _state.value = s }

    private suspend fun heartbeat() {
        var t = 0
        while (true) {
            delay(5000)
            sendRaw("ping", jsonOf("t" to System.nanoTime()))
            if (++t % 6 == 1) deviceState?.let { sendRaw("device.state", it) }
            val p95 = rtt.p95()
            if (_state.value == LinkState.ONLINE && p95 != null && p95 > 400) _state.value = LinkState.DEGRADED
            else if (_state.value == LinkState.DEGRADED && (p95 ?: 0.0) <= 300) _state.value = LinkState.ONLINE
        }
    }

    /** Returns non-null to end the session. */
    private suspend fun handle(type: String, b: JsonObject, rec: HostRecord, token: String): Outcome? {
        when (type) {
            "hello.ok" -> b.str("hostName")?.let { hostName.value = it }
            "auth.challenge" -> sendRaw("auth.proof", jsonOf("deviceId" to rec.deviceId, "deviceToken" to token, "challenge" to b.str("challenge")))
            "auth.ok" -> {
                sessionId = b.str("sessionId"); httpToken = b.str("httpToken")
                remotePaused = b.bool("remotePaused") == true
                b.obj("wol")?.let { w -> w.str("mac")?.let { creds.updateWol(WolInfo(it, w.str("broadcast"), w.str("ip"), w.str("adapter"), w.long("port")?.toInt() ?: 9)) } }
                connectedAddress?.let { creds.updateAddresses(it) }
                backoff.reset(); _error.value = null
                _state.value = LinkState.ONLINE
                resendSubscription()
                deviceState?.let { sendRaw("device.state", it) }
            }
            "error" -> {
                val code = b.str("code") ?: "INTERNAL_ERROR"
                val e = LinkError(code, b.str("message") ?: ErrorText.of(code), b.str("hint"))
                when (code) {
                    "DEVICE_REVOKED" -> { fail(LinkState.REVOKED, code, e.message); creds.clear(); return Outcome.TERMINAL }
                    "AUTH_REQUIRED" -> if (httpToken == null) { fail(LinkState.REVOKED, code, e.message); return Outcome.TERMINAL }
                    "VERSION_MISMATCH" -> { fail(LinkState.VERSION_MISMATCH, code, e.message); return Outcome.TERMINAL }
                    else -> {
                        b.str("requestId")?.let { rid -> pendingRequests.remove(rid)?.let { tile -> setRun(tile, TileRun(RunState.FAILED, e.message, code)) } }
                        _events.tryEmit(DeckEvent.Toast(e.message + (e.hint?.let { "\n$it" } ?: "")))
                    }
                }
            }
            "ping" -> sendRaw("pong", jsonOf("t" to b["t"]))
            "pong" -> b.long("echo")?.let { rtt.add((System.nanoTime() - it) / 1e6) }
            "profile.manifest" -> scope.launch(Dispatchers.IO) { syncTo(b) }
            "page.suggest" -> _events.tryEmit(DeckEvent.PageSuggest(b.str("pageId"), b.str("relative"), b.str("source") ?: ""))
            "page.select" -> b.str("pageId")?.let { _events.tryEmit(DeckEvent.PageRestore(it)) }
            "action.accepted" -> b.str("tileId")?.let { setRun(it, TileRun(RunState.RUNNING)) }
            "action.progress" -> {
                val cid = b.str("confirmId")
                if (cid != null) _events.tryEmit(DeckEvent.ConfirmRequest(cid, b.str("message") ?: Ui.t("계속할까요?")))
                else b.str("tileId")?.let { setRun(it, TileRun(RunState.RUNNING, progress = b)) }
            }
            "action.result" -> {
                val rid = b.str("requestId")
                val tile = b.str("tileId") ?: rid?.let { pendingRequests[it] }
                rid?.let { pendingRequests.remove(it) }
                val st = b.str("status")
                if (tile != null) setRun(tile, when (st) {
                    "SUCCESS" -> TileRun(RunState.SUCCESS, b.str("message"))
                    "UNKNOWN_OUTCOME" -> TileRun(RunState.UNKNOWN, ErrorText.of("UNKNOWN_OUTCOME", b.str("message")), st)
                    else -> TileRun(RunState.FAILED, ErrorText.of(b.str("code"), b.str("message")) + (b.str("hint")?.takeIf { it.isNotBlank() }?.let { "\n$it" } ?: ""), b.str("code"))
                })
                if (b.str("code") == "REVISION_STALE") _events.tryEmit(DeckEvent.Toast(ErrorText.of("REVISION_STALE")))
            }
            "control.state" -> {
                val tile = b.str("tileId"); val v = b.num("value")
                if (tile != null && v != null) controlReadback.value = controlReadback.value + (tile to v)
            }
            "telemetry.catalog" -> telemetry.setCatalog(b)
            "telemetry.snapshot" -> telemetry.applySnapshot(b)
            "telemetry.delta" -> telemetry.applyDelta(b)
            "app.state" -> { appState.value = b; remotePaused = b.bool("remotePaused") == true }
            "media.state" -> mediaState.value = b
            "media.spectrum" -> spectrum.value = if (b.bool("silent") == true) null else (b["bands"] as? JsonArray)?.map { it.jsonPrimitive.content.toFloat() }?.toFloatArray()
            // v1.5.0: the PC downloaded a newer APK for this device and offers it over the LAN
            "update.offer" -> pcUpdate.value = b
            // v1.6.0: the answer to a deck edit committed from this device
            "profile.edit.result" -> b.str("requestId")?.let { rid -> editWaiters.remove(rid)?.invoke(b) }
            "deck.restore.result" -> b.str("requestId")?.let { rid -> editWaiters.remove(rid)?.invoke(b) }
            "preset.import.result" -> b.str("requestId")?.let { rid -> editWaiters.remove(rid)?.invoke(b) }
            "automation.state" -> automation.value = b
            "ambient.state" -> if (b.str("mode") == "enter") _events.tryEmit(DeckEvent.AmbientEnter)
            "alert" -> _events.tryEmit(DeckEvent.Alert(b.str("message") ?: "", b.str("level") ?: "info", b.str("state")))
            // v2.0.0 live surfaces: the PC pushes, the deck follows
            "foreground.state" -> foreground.value = Foreground(b.str("process") ?: "", b.str("title") ?: "", b.long("pid")?.toInt(), b.long("at") ?: System.currentTimeMillis())
            "clipboard.state" -> clipboard.value = b
            "mixer.state" -> mixer.value = b
            "screen.frame" -> screenFrame.value = b
            "live.result" -> b.str("requestId")?.let { rid -> liveWaiters.remove(rid)?.invoke(b) }
        }
        return null
    }

    private fun failPending() {
        for ((rid, tile) in pendingRequests) setRun(tile, TileRun(RunState.UNKNOWN, Ui.t("연결이 끊겨 결과를 확인하지 못했습니다. 자동으로 다시 실행하지 않습니다."), "UNKNOWN_OUTCOME"))
        pendingRequests.clear()
    }

    private fun sendRaw(type: String, body: JsonObject): Boolean = ws?.send(EnvelopeCodec.encode(type, body, seq.incrementAndGet(), sessionId)) ?: false

    // ───────────── profile sync (spec §16.3) ─────────────

    private val syncLock = kotlinx.coroutines.sync.Mutex()

    private suspend fun syncTo(man: JsonObject) = syncLock.lock().let {
        try { doSync(man) } finally { syncLock.unlock() }
    }

    private suspend fun doSync(man: JsonObject) {
        val profileId = man.str("profileId") ?: return
        val revision = man.long("revision") ?: return
        val hash = man.str("snapshotHash") ?: return
        val meta = profiles.loadMeta()
        if (meta != null && meta.profileId == profileId && meta.revision == revision && meta.snapshotHash == hash && _profile.value != null &&
            _profile.value!!.assetHashes().all { assets.has(it) }) {
            sendRaw("profile.ack", jsonOf("profileId" to profileId, "revision" to revision, "cached" to true))
            return
        }
        val client = http ?: return
        val addr = connectedAddress ?: return
        val port = creds.load()?.port ?: return
        val tok = httpToken ?: return
        val prev = _state.value
        _state.value = LinkState.SYNCING
        try {
            _sync.value = SyncProgress(Ui.t("구성 받는 중"), 0, man.long("snapshotBytes") ?: 0)
            val json = client.newCall(Request.Builder().url("https://$addr:$port/v1/profile/$profileId/revision/$revision").header("Authorization", "Bearer $tok").build()).execute().use { r ->
                if (!r.isSuccessful) throw IllegalStateException("SYNC_FAILED")
                r.body!!.bytes()
            }
            if (ProfileCache.sha256(json) != hash) throw IllegalStateException("ASSET_HASH_MISMATCH")
            val incoming = DeckJson.decodeFromString(Profile.serializer(), String(json))
            val list = (man["assets"] as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()
            val missing = list.filter { a -> a.str("hash")?.let { !assets.has(it) } == true }
            val needBytes = missing.sumOf { it.long("bytes") ?: 0 }
            if (needBytes > 0 && assets.freeBytes() < needBytes + 64L * 1024 * 1024) {
                sendRaw("profile.nack", jsonOf("revision" to revision, "code" to "DISK_FULL", "reason" to Ui.f("필요 {p0}MiB, 여유 {p1}MiB", "p0" to needBytes / 1048576, "p1" to assets.freeBytes() / 1048576)))
                _error.value = LinkError("DISK_FULL", ErrorText.of("DISK_FULL"))
                return
            }
            var done = 0L
            for (a in missing) {
                val h = a.str("hash")!!
                var attempt = 0
                while (true) {
                    try {
                        client.newCall(Request.Builder().url("https://$addr:$port/v1/assets/$h").header("Authorization", "Bearer $tok").build()).execute().use { r ->
                            if (!r.isSuccessful) throw IllegalStateException("SYNC_FAILED")
                            val base = done
                            assets.store(h, a.long("bytes"), r.body!!.byteStream()) { n -> _sync.value = SyncProgress(Ui.t("파일 받는 중"), base + n, needBytes) }
                        }
                        break
                    } catch (e: Exception) { if (++attempt >= 3) throw e; delay(500L * attempt) }
                }
                done += a.long("bytes") ?: 0
            }
            if (!incoming.assetHashes().all { assets.has(it) }) throw IllegalStateException("SYNC_FAILED")
            val p = profiles.commit(json, hash) // atomic switch
            _profile.value = p
            lastSyncAt = System.currentTimeMillis()
            assets.prune(p.assetHashes())
            sendRaw("profile.ack", jsonOf("profileId" to profileId, "revision" to revision))
            resendSubscription()
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            val code = e.message?.takeIf { it.matches(Regex("[A-Z_]+")) } ?: "SYNC_FAILED"
            log("sync failed: $code ${e.javaClass.simpleName}")
            sendRaw("profile.nack", jsonOf("revision" to revision, "code" to code, "reason" to (e.message ?: e.javaClass.simpleName)))
            _error.value = LinkError(code, ErrorText.of(code))
        } finally {
            _sync.value = null
            if (_state.value == LinkState.SYNCING) _state.value = if (ws != null) (if (prev == LinkState.DEGRADED) prev else LinkState.ONLINE) else LinkState.OFFLINE
        }
    }

    // ───────────── commands ─────────────

    private fun setRun(tileId: String, r: TileRun) { tileRuns.value = tileRuns.value + (tileId to r) }
    fun clearRun(tileId: String) { tileRuns.value = tileRuns.value - tileId }

    /** Sends action.invoke for a PC-authored tile binding. Never queued: offline taps fail immediately. */
    fun invoke(tileId: String, gesture: String, confirmed: Boolean = false): Boolean {
        val p = _profile.value
        if (p == null || !_state.value.canControl || ws == null) { setRun(tileId, TileRun(RunState.FAILED, ErrorText.of("OFFLINE"), "OFFLINE")); return false }
        val rid = UUID.randomUUID().toString()
        pendingRequests[rid] = tileId
        setRun(tileId, TileRun(RunState.PENDING))
        val ok = sendRaw("action.invoke", jsonOf("requestId" to rid, "profileId" to p.profileId, "revision" to p.revision, "tileId" to tileId, "gesture" to gesture, "confirmed" to confirmed))
        if (!ok) { pendingRequests.remove(rid); setRun(tileId, TileRun(RunState.FAILED, ErrorText.of("OFFLINE"), "OFFLINE")); return false }
        scope.launch {
            delay(20_000)
            if (pendingRequests.remove(rid) != null) setRun(tileId, TileRun(RunState.UNKNOWN, Ui.t("응답이 없어 결과를 확인하지 못했습니다"), "UNKNOWN_OUTCOME"))
        }
        return true
    }

    fun cancelRequest(tileId: String) { pendingRequests.entries.firstOrNull { it.value == tileId }?.let { sendRaw("action.cancel", jsonOf("requestId" to it.key)) } }

    // ── v1.6.0 deck editor: commit the whole profile, the PC validates and makes a new revision ──
    private val editWaiters = java.util.concurrent.ConcurrentHashMap<String, (JsonObject) -> Unit>()

    /** Sends the edited deck to the PC. Never queued: with no session the callback says so immediately. */
    fun editProfile(profile: JsonObject, baseRevision: Long, note: String, onResult: (JsonObject) -> Unit): Boolean {
        if (!_state.value.canControl || ws == null) { onResult(jsonOf("ok" to false, "error" to "offline")); return false }
        val rid = UUID.randomUUID().toString()
        editWaiters[rid] = onResult
        val ok = sendRaw("profile.edit", jsonOf("requestId" to rid, "profile" to profile, "baseRevision" to baseRevision, "note" to note))
        if (!ok) { editWaiters.remove(rid); onResult(jsonOf("ok" to false, "error" to "offline")); return false }
        scope.launch { delay(15_000); editWaiters.remove(rid)?.invoke(jsonOf("ok" to false, "error" to "timeout")) }
        return true
    }

    /** Restores a deck backup as a new profile on the PC (the current deck is left untouched). */
    fun restoreDeck(profile: JsonObject, name: String, onResult: (JsonObject) -> Unit): Boolean {
        if (!_state.value.canControl || ws == null) { onResult(jsonOf("ok" to false, "error" to "offline")); return false }
        val rid = UUID.randomUUID().toString()
        editWaiters[rid] = onResult
        val ok = sendRaw("deck.restore", jsonOf("requestId" to rid, "profile" to profile, "name" to name))
        if (!ok) { editWaiters.remove(rid); onResult(jsonOf("ok" to false, "error" to "offline")); return false }
        scope.launch { delay(20_000); editWaiters.remove(rid)?.invoke(jsonOf("ok" to false, "error" to "timeout")) }
        return true
    }

    /** Asks the PC to import a community preset (it sanitises the deck before it becomes a profile). */
    fun importPreset(id: String, preset: JsonObject, onResult: (JsonObject) -> Unit): Boolean {
        if (!_state.value.canControl || ws == null) { onResult(jsonOf("ok" to false, "error" to "offline")); return false }
        val rid = UUID.randomUUID().toString()
        editWaiters[rid] = onResult
        val ok = sendRaw("preset.import", jsonOf("requestId" to rid, "id" to id, "preset" to preset))
        if (!ok) { editWaiters.remove(rid); onResult(jsonOf("ok" to false, "error" to "offline")); return false }
        scope.launch { delay(20_000); editWaiters.remove(rid)?.invoke(jsonOf("ok" to false, "error" to "timeout")) }
        return true
    }

    /** Plain HTTPS for the public version / preset catalogue (the pinned client only talks to the paired PC). */
    private val publicHttp: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(8, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(90, java.util.concurrent.TimeUnit.SECONDS)
            .build()
    }
    fun publicHttpClient(): OkHttpClient = publicHttp

    /** Continuous control (slider/dial/joystick/touchpad). Monotonic per-tile seq lets the PC drop late input. */
    fun control(tileId: String, phase: String, vararg values: Pair<String, Any?>): Boolean {
        val p = _profile.value ?: return false
        if (!_state.value.canControl) return false
        val s = controlSeq.getOrPut(tileId) { AtomicLong() }.incrementAndGet()
        val type = if (phase == "end") "control.end" else "control.update"
        return sendRaw(type, jsonOf("tileId" to tileId, "revision" to p.revision, "seq" to s, "phase" to phase, *values))
    }

    fun subscribe(ids: Set<String>, spectrumOn: Boolean, fxAudioOn: Boolean = false) {
        val next = Triple(ids, spectrumOn, fxAudioOn)
        if (subscription == next) return
        subscription = next
        resendSubscription()
    }

    private fun resendSubscription() {
        val (ids, sp, fx) = subscription
        if (ws != null && httpToken != null) sendRaw("telemetry.subscribe", jsonOf("sensorIds" to ids.toList(), "spectrum" to sp, "fxAudio" to fx, "historySamples" to 120))
    }

    fun pageSelected(pageId: String, manual: Boolean) = sendRaw("page.select", jsonOf("pageId" to pageId, "manual" to manual))
    fun setPinned(pinned: Boolean) = sendRaw("page.pin", jsonOf("pinned" to pinned))
    fun answerConfirm(id: String, accept: Boolean) = sendRaw("action.confirm", jsonOf("confirmId" to id, "accept" to accept))
    fun reportAmbient(mode: String) = sendRaw("ambient.state", jsonOf("mode" to mode))
    fun setDeviceState(o: JsonObject) { deviceState = o; if (_state.value.canControl) sendRaw("device.state", o) }

    fun assetUrl(hash: String): String? = assets.file(hash).takeIf { it.exists() }?.absolutePath
    fun thumbRequest(hash: String): Request? {
        val addr = connectedAddress ?: return null; val port = creds.load()?.port ?: return null; val t = httpToken ?: return null
        return Request.Builder().url("https://$addr:$port/v1/media/thumb/$hash").header("Authorization", "Bearer $t").build()
    }
    fun httpClient(): OkHttpClient? = http

    /** Downloads an APK the connected PC cached for this device (update.offer) with the authenticated, pinned client. */
    suspend fun fetchPcUpdate(fileName: String, sha256: String): ByteArray = withContext(Dispatchers.IO) {
        val addr = connectedAddress ?: throw java.io.IOException("not connected")
        val port = creds.load()?.port ?: throw java.io.IOException("no host")
        val t = httpToken ?: throw java.io.IOException("no session")
        val client = http ?: throw java.io.IOException("no client")
        val req = Request.Builder().url("https://$addr:$port/v1/update/${java.net.URLEncoder.encode(fileName, "UTF-8")}")
            .header("Authorization", "Bearer $t").build()
        val bytes = client.newCall(req).execute().use { r ->
            if (!r.isSuccessful) throw java.io.IOException("HTTP ${r.code}")
            r.body?.bytes() ?: throw java.io.IOException("empty body")
        }
        val hash = java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        if (!hash.equals(sha256, true)) throw java.io.IOException("SHA-256 mismatch")
        bytes
    }

    // ───────────── v2.0.0 live surfaces ─────────────
    // Foreground app, clipboard, mixer, screen mini-view, floating trackpad/keyboard and one-tap actions all speak one
    // request/response pair (live.request → live.result) over the authenticated socket; the PC pushes state changes on
    // its own (foreground.state / clipboard.state / mixer.state / screen.frame). Nothing is queued while offline.

    data class Foreground(val process: String, val title: String, val pid: Int?, val at: Long)

    val foreground = MutableStateFlow<Foreground?>(null)
    val clipboard = MutableStateFlow<JsonObject?>(null)
    val mixer = MutableStateFlow<JsonObject?>(null)
    val screenFrame = MutableStateFlow<JsonObject?>(null)
    private val liveWaiters = ConcurrentHashMap<String, (JsonObject) -> Unit>()

    private fun jvalue(v: Any?): kotlinx.serialization.json.JsonElement? = when (v) {
        null -> null
        is kotlinx.serialization.json.JsonElement -> v
        is Boolean -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is String -> JsonPrimitive(v)
        is Collection<*> -> JsonArray(v.map { jvalue(it) ?: kotlinx.serialization.json.JsonNull })
        else -> JsonPrimitive(v.toString())
    }

    private fun liveSendRaw(op: String, extra: Map<String, Any?>, requestId: String?): Boolean {
        if (ws == null || httpToken == null) return false
        val body = buildMap<String, Any?> {
            put("op", op)
            putAll(extra)
            if (requestId != null) put("requestId", requestId)
        }
        return sendRaw("live.request", JsonObject(body.mapValues { jvalue(it.value) ?: kotlinx.serialization.json.JsonNull }))
    }

    /** Fire-and-forget live message (pointer/keys/screen control). Returns false when offline. */
    private fun liveFire(op: String, extra: Map<String, Any?> = emptyMap()): Boolean = liveSendRaw(op, extra, null)

    /** Request/response live message; always answers (offline/timeout become ok=false with a code). */
    suspend fun live(op: String, extra: Map<String, Any?> = emptyMap(), timeoutMs: Long = 6000): JsonObject = withContext(Dispatchers.Default) {
        if (!_state.value.canControl) return@withContext jsonOf("ok" to false, "code" to "OFFLINE", "message" to Ui.t("PC에 연결되어 있지 않습니다"))
        val rid = UUID.randomUUID().toString()
        val slot = CompletableDeferred<JsonObject>()
        liveWaiters[rid] = { slot.complete(it) }
        if (!liveSendRaw(op, extra, rid)) { liveWaiters.remove(rid); return@withContext jsonOf("ok" to false, "code" to "OFFLINE", "message" to Ui.t("PC에 연결되어 있지 않습니다")) }
        withTimeoutOrNull(timeoutMs) { slot.await() } ?: run {
            liveWaiters.remove(rid)
            jsonOf("ok" to false, "code" to "TIMEOUT", "message" to Ui.t("PC 응답이 없습니다"))
        }
    }

    fun pointer(kind: String, dx: Double = 0.0, dy: Double = 0.0): Boolean =
        liveFire("pointer", mapOf("kind" to kind, "dx" to dx, "dy" to dy))

    fun keyText(text: String): Boolean = text.take(2000).takeIf { it.isNotEmpty() }?.let { liveFire("key.text", mapOf("text" to it)) } ?: false

    fun keyHotkey(keys: List<String>): Boolean = keys.isEmpty().not() && liveFire("key.hotkey", mapOf("keys" to keys.take(6)))

    suspend fun quick(type: String, args: JsonObject = JsonObject(emptyMap())): JsonObject = live("quick", mapOf("type" to type, "args" to args))

    suspend fun clipGet(kind: String): JsonObject = live("clipboard.get", mapOf("kind" to kind))
    suspend fun clipSet(text: String): JsonObject = live("clipboard.set", mapOf("text" to text.take(65536)))
    suspend fun clipImageSet(dataUrl: String): JsonObject = live("clipboard.setImage", mapOf("base64" to dataUrl), timeoutMs = 12000)

    suspend fun mixerList(): JsonObject = live("mixer.list")
    suspend fun mixerSet(process: String, volume: Double?, mute: Boolean?): JsonObject =
        live("mixer.set", mapOf("process" to process, "volume" to volume, "mute" to mute))

    fun screenSubscribe(fps: Int, quality: Int, maxWidth: Int): Boolean =
        liveFire("screen.subscribe", mapOf("fps" to fps.coerceIn(1, 15), "quality" to quality.coerceIn(20, 90), "maxWidth" to maxWidth.coerceIn(240, 1920)))
    fun screenUnsubscribe(): Boolean = liveFire("screen.unsubscribe")
    fun screenPause(on: Boolean): Boolean = liveFire("screen.pause", mapOf("on" to on))

    fun watchClipboard(on: Boolean): Boolean = liveFire("clipboard.watch", mapOf("on" to on))
    fun watchMixer(on: Boolean): Boolean = liveFire("mixer.watch", mapOf("on" to on))

    /** Seeds the app chip once; the PC pushes every later change. */
    suspend fun foregroundNow(): JsonObject = live("foreground", timeoutMs = 3000)

    /** Stores a MAC/broadcast pair on the tablet so WOL works while the PC is off (and tells the PC for the next boot). */
    suspend fun wolSet(mac: String, broadcast: String?): JsonObject {
        val canon = normalizeMac(mac) ?: return jsonOf("ok" to false, "code" to "INVALID_MESSAGE", "message" to Ui.t("MAC 주소 형식이 아닙니다"))
        val prev = creds.load()?.wol
        creds.updateWol(WolInfo(canon, broadcast?.takeIf { it.isNotBlank() } ?: prev?.broadcast, prev?.ip, prev?.adapter, prev?.port ?: 9))
        val remote = if (_state.value.canControl) live("wol.set", mapOf("mac" to canon, "broadcast" to broadcast), timeoutMs = 4000) else null
        return jsonOf("ok" to true, "mac" to canon, "broadcast" to (broadcast ?: prev?.broadcast), "savedOnPc" to (remote?.bool("ok") == true))
    }

    fun wolInfo(): WolInfo? = creds.load()?.wol

    private fun normalizeMac(mac: String): String? {
        val hex = mac.filter { it.isDigit() || it.lowercaseChar() in 'a'..'f' }.uppercase()
        if (hex.length != 12) return null
        return hex.chunked(2).joinToString(":")
    }

    // ───────────── Wake-on-LAN (spec §17.2) ─────────────

    /** Sends the magic packet to the paired NIC only. Delivery ≠ boot: success is shown only after authenticated reconnect. */
    suspend fun wake(): String = withContext(Dispatchers.IO) {
        val w = creds.load()?.wol ?: return@withContext Ui.t("PC의 Wake-on-LAN 정보가 없습니다. PC가 켜진 상태에서 한 번 연결해 주세요.")
        val pkt = Wol.magicPacket(w.mac)
        val targets = listOfNotNull(w.broadcast, "255.255.255.255").distinct()
        DatagramSocket().use { s ->
            s.broadcast = true
            repeat(3) { for (t in targets) for (port in setOf(w.port, 9, 7)) try { s.send(DatagramPacket(pkt, pkt.size, InetAddress.getByName(t), port)) } catch (_: Exception) {} ; delay(150) }
        }
        retryNow()
        Ui.f("매직 패킷 전송 완료 ({p0}) — 부팅 확인 대기 중", "p0" to targets.joinToString())
    }

    /** Waits up to timeout for an authenticated session; true only on real reconnect. */
    suspend fun awaitOnline(timeoutMs: Long): Boolean = withTimeoutOrNull(timeoutMs) {
        while (!_state.value.canControl) { retryNow(); delay(3000) }
        true
    } ?: false
}

/** Per-sensor values + short history. Each sensor has its own flow so tiles recompose independently. */
class TelemetryStore {
    data class Meta(val id: String, val name: String, val unit: String, val group: String, val status: String, val kind: String = "number")
    data class Value(val v: Double?, val status: String, val ts: Long, val text: String?, val history: List<Pair<Long, Double?>>)

    val catalog = MutableStateFlow<Map<String, Meta>>(emptyMap())
    /** UI hook: (sensorId, value, isSnapshotWithHistory). */
    @Volatile var listener: ((String, Value, Boolean) -> Unit)? = null
    private val flows = ConcurrentHashMap<String, MutableStateFlow<Value>>()

    fun flow(id: String): StateFlow<Value> = flows.getOrPut(id) { MutableStateFlow(Value(null, if (catalog.value.isEmpty() || id in catalog.value) "WAITING" else "UNSUPPORTED", 0, null, emptyList())) }

    fun setCatalog(b: JsonObject) {
        catalog.value = (b["sensors"] as? JsonArray)?.mapNotNull { it as? JsonObject }?.associate { s ->
            val id = s.str("id") ?: ""
            id to Meta(id, s.str("name") ?: id, s.str("unit") ?: "", s.str("group") ?: "", s.str("status") ?: "OK", s.str("kind") ?: "number")
        } ?: emptyMap()
        for ((id, f) in flows) if (id !in catalog.value && f.value.v == null) f.value = f.value.copy(status = "UNSUPPORTED")
    }

    fun applySnapshot(b: JsonObject) {
        for (s in (b["sensors"] as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()) {
            val id = s.str("id") ?: continue
            val hist = (s["history"] as? JsonArray)?.mapNotNull { e -> (e as? JsonArray)?.let { a -> a[0].jsonPrimitive.content.toLong() to (a[1] as? JsonPrimitive)?.content?.toDoubleOrNull() } } ?: emptyList()
            val value = Value(s.num("v"), s.str("status") ?: "OK", s.long("ts") ?: 0, s.str("text"), hist.takeLast(900))
            (flows.getOrPut(id) { MutableStateFlow(Value(null, "WAITING", 0, null, emptyList())) }).value = value
            listener?.invoke(id, value, true)
        }
    }

    fun applyDelta(b: JsonObject) {
        for (s in (b["samples"] as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()) {
            val id = s.str("id") ?: continue
            val v = s.num("v"); val ts = s.long("ts") ?: System.currentTimeMillis()
            val st = s.str("s") ?: "OK"
            listener?.invoke(id, Value(v, st, ts, s.str("t"), emptyList()), false)
            val f = flows[id] ?: continue // no native observer
            val h = f.value.history
            f.value = Value(v, st, ts, s.str("t"), (if (h.size >= 900) h.drop(h.size - 899) else h) + (ts to (if (st == "OK") v else null)))
        }
    }

    fun markDisconnected() { for (f in flows.values) if (f.value.status == "OK") f.value = f.value.copy(status = "DISCONNECTED") }
}
