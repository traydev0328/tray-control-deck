package com.tray.controldeck.web

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import com.tray.controldeck.DeckApp
import com.tray.controldeck.protocol.jsonOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Sound-reactive theme from the *device* microphone (v1.6.0).
 *
 * The PC's own audio already reaches the deck as `fx.audio` frames when the engine sends them. When the tablet is used
 * away from the PC — or the PC cannot capture its output — this reads the phone's microphone instead, computes the same
 * kind of frame (`level`, `peak`, `beat`) and the theme reacts to the room. It is strictly opt-in: nothing is recorded
 * until the switch is turned on, it asks for the microphone permission at that moment, and no audio is stored or sent
 * anywhere — only the three numbers leave this object.
 */
object MicFx {
    private var job: Job? = null

    fun hasPermission(ctx: Context) = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun status(ctx: Context): JsonObject = jsonOf("on" to (job?.isActive == true), "permission" to hasPermission(ctx))

    fun stop() { job?.cancel(); job = null }

    /** Starts (or stops) the microphone analysis. `emit` receives {level, peak, beat} at ~20 fps. */
    fun set(app: DeckApp, scope: CoroutineScope, on: Boolean, emit: (JsonObject) -> Unit): JsonObject {
        if (!on) { stop(); return jsonOf("ok" to true, "on" to false) }
        if (!hasPermission(app)) return jsonOf("ok" to false, "error" to "permission")
        if (job?.isActive == true) return jsonOf("ok" to true, "on" to true)
        job = scope.launch(Dispatchers.IO) {
            val rate = 44_100
            val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (min <= 0) { emit(jsonOf("error" to "unavailable")); return@launch }
            val rec = try {
                AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, min * 2)
            } catch (e: Exception) { emit(jsonOf("error" to (e.message ?: "unavailable"))); return@launch }
            if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); emit(jsonOf("error" to "unavailable")); return@launch }
            try {
                rec.startRecording()
                val buf = ShortArray(1024)
                var avg = 0.02
                var lastBeat = 0L
                while (isActive) {
                    val n = rec.read(buf, 0, buf.size)
                    if (n <= 0) { delay(40); continue }
                    var sum = 0.0
                    var peakRaw = 0
                    for (i in 0 until n) { val v = buf[i].toInt(); sum += v.toDouble() * v; peakRaw = max(peakRaw, abs(v)) }
                    val rms = sqrt(sum / n) / 32768.0
                    // level: perceptual-ish scaling so quiet rooms do not look like silence and loud music does not clip
                    val level = (rms * 8.0).coerceIn(0.0, 1.0)
                    val peak = (peakRaw / 32768.0).coerceIn(0.0, 1.0)
                    avg = avg * 0.92 + level * 0.08
                    val now = System.currentTimeMillis()
                    val beat = level > max(0.06, avg * 1.7) && now - lastBeat > 180
                    if (beat) lastBeat = now
                    emit(jsonOf("level" to level, "peak" to peak, "beat" to beat, "source" to "mic"))
                    delay(45)
                }
            } catch (_: Exception) {
            } finally {
                runCatching { rec.stop() }
                runCatching { rec.release() }
            }
        }
        return jsonOf("ok" to true, "on" to true)
    }
}
