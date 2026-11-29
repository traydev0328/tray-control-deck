package com.tray.controldeck

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.tray.controldeck.protocol.jsonOf
import com.tray.controldeck.web.AssetServer
import com.tray.controldeck.web.BiometricGate
import com.tray.controldeck.web.BundleManager
import com.tray.controldeck.web.DeckBridge
import com.tray.controldeck.web.HostUi
import com.tray.controldeck.web.ORIGIN
import com.tray.controldeck.web.QrScannerOverlay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/**
 * Hosts the HTML Player UI. The engine (TLS client, pairing, sync, Keystore, NSD, WOL) stays native; the WebView only renders
 * local assets and talks to it through [DeckBridge].
 */
class MainActivity : ComponentActivity(), HostUi {
    private val app get() = application as DeckApp
    private lateinit var web: WebView
    private lateinit var bridge: DeckBridge
    private var scanCallback: ((JsonObject) -> Unit)? = null
    private var scanning by mutableStateOf(false)
    private var ambientActive = false

    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) scanning = true else finishScan(jsonOf("denied" to true))
    }

    // v1.6.0: microphone for the sound-reactive theme — asked only when the switch is turned on.
    private var micCallback: ((Boolean) -> Unit)? = null
    private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        val cb = micCallback; micCallback = null; cb?.invoke(ok)
    }

    // v1.6.0: deck backup restore — the user picks the file, nothing is read without that choice.
    private var docCallback: ((JsonObject) -> Unit)? = null
    private val openDocument = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val cb = docCallback; docCallback = null; back.isEnabled = scanning
        if (uri == null) { cb?.invoke(jsonOf("ok" to false, "cancelled" to true)); return@registerForActivityResult }
        val r = try {
            val text = contentResolver.openInputStream(uri)?.use { s ->
                val buf = s.readBytes()
                if (buf.size > 24 * 1024 * 1024) throw IllegalStateException("file too large") else String(buf, Charsets.UTF_8)
            } ?: throw IllegalStateException("cannot read the file")
            jsonOf("ok" to true, "name" to (uri.lastPathSegment ?: "backup.json"), "text" to text)
        } catch (e: Exception) { jsonOf("ok" to false, "error" to (e.message ?: e.javaClass.simpleName)) }
        cb?.invoke(r)
    }

    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() { if (scanning) finishScan(jsonOf("cancelled" to true)) else bridge.emit("back", null) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        WindowCompat.getInsetsController(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        web = WebView(this).apply { layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT) }
        DeckBridge.configure(web)
        web.webViewClient = AssetServer(this, app.client.assets)
        bridge = DeckBridge(app, web, this, lifecycleScope)
        web.addJavascriptInterface(bridge, "TrayNative")
        // v1.6.0: a bundle that never painted is dropped before the page is shown (brick protection).
        val startup = runCatching { BundleManager.decideStartup(this) }.getOrNull()
        if (startup != null && startup.action == "rollback") app.log("OTA bundle rolled back: ${startup.reason}")
        val activeBundle = BundleManager.activeVersion(this)
        // keep content out of display cutouts (camera notch)
        ViewCompat.setOnApplyWindowInsetsListener(web) { v, insets ->
            val c = insets.getInsets(WindowInsetsCompat.Type.displayCutout()); v.setPadding(c.left, c.top, c.right, c.bottom); insets
        }
        loadPlayer(activeBundle)
        if (activeBundle != null) lifecycleScope.launch {
            if (BundleManager.watchdog(this@MainActivity, activeBundle)) {
                app.log("OTA bundle watchdog fired (no health in 6s) — loading the built-in UI")
                loadPlayer(BundleManager.activeVersion(this@MainActivity))
            }
        }
        bridge.start()
        onBackPressedDispatcher.addCallback(this, back)
        setContent {
            Box(Modifier.fillMaxSize()) {
                AndroidView(factory = { web }, modifier = Modifier.fillMaxSize())
                if (scanning) QrScannerOverlay(onResult = { finishScan(jsonOf("text" to it)) }, onCancel = { finishScan(jsonOf("cancelled" to true)) })
            }
        }
    }

    /** Loads the player page, marking which bundle (if any) is being shown so the page can report health. */
    private fun loadPlayer(bundleVersion: String?) {
        val q = "native=" + java.util.Locale.getDefault().toLanguageTag() + "&default=" + BuildConfig.DEFAULT_LANG +
            (bundleVersion?.let { "&bundle=" + android.net.Uri.encode(it) } ?: "")
        web.loadUrl("$ORIGIN/ui/index.html?$q")
    }

    override fun requestQrScan(onResult: (JsonObject) -> Unit) {
        scanCallback = onResult
        back.isEnabled = true
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) scanning = true
        else cameraPermission.launch(Manifest.permission.CAMERA)
    }

    private fun finishScan(r: JsonObject) {
        scanning = false
        scanCallback?.invoke(r); scanCallback = null
    }

    override fun setOverlayOpen(open: Boolean) { back.isEnabled = open || scanning }

    override fun requestBiometric(title: String, subtitle: String, onResult: (JsonObject) -> Unit) {
        BiometricGate.prompt(this, title, subtitle, onResult)
    }

    override fun requestMicPermission(onResult: (Boolean) -> Unit) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { onResult(true); return }
        micCallback = onResult
        micPermission.launch(Manifest.permission.RECORD_AUDIO)
    }

    override fun requestDocument(onResult: (JsonObject) -> Unit) {
        docCallback = onResult
        back.isEnabled = true
        openDocument.launch(arrayOf("application/json", "application/octet-stream", "text/plain", "*/*"))
    }

    /** Window-only brightness for ambient/night (never changes the system setting). */
    override fun setAmbientScreen(active: Boolean, brightness: Float) {
        ambientActive = active
        window.attributes = window.attributes.apply { screenBrightness = if (!active || brightness < 0) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else brightness.coerceIn(0.02f, 1f) }
        applyKeepOn()
    }

    /** FLAG_KEEP_SCREEN_ON only while this activity is in the foreground and the user's policy allows it. */
    override fun applyKeepOn() {
        val on = when (app.prefs.keepScreenOn) { "always" -> true; "charging" -> DeviceStatus.charging.value; else -> false }
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    override fun onStart() { super.onStart(); app.client.start(); applyKeepOn(); web.onResume() }

    /** Background: stop the connection (no polling) — the PC releases any held inputs on disconnect. */
    override fun onStop() {
        super.onStop()
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (!isChangingConfigurations) { app.client.stop(); app.client.telemetry.markDisconnected() }
        web.onPause()
    }

    override fun onDestroy() { bridge.stop(); web.destroy(); super.onDestroy() }
}
