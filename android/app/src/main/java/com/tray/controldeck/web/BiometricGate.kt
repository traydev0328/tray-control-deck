package com.tray.controldeck.web

import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import com.tray.controldeck.protocol.Ui
import com.tray.controldeck.protocol.jsonOf
import kotlinx.serialization.json.JsonObject

/**
 * Biometric / device-credential gate for locked buttons (v1.6.0).
 *
 * Uses the platform BiometricPrompt (no extra dependency): fingerprint or face where the device has it, and the
 * device PIN/pattern/password as the allowed fallback, so a button protected by "both" can always be opened by its
 * owner. When the device has no secure lock screen there is nothing the OS can verify, and the answer says exactly
 * that — the deck then falls back to the profile's own PIN, never to "unlocked because it failed".
 */
object BiometricGate {
    fun canPrompt(ctx: Context): Boolean {
        val km = ctx.getSystemService(android.app.KeyguardManager::class.java) ?: return false
        if (km.isDeviceSecure != true) return false
        return Build.VERSION.SDK_INT >= 29
    }

    fun status(ctx: Context): JsonObject {
        val km = ctx.getSystemService(android.app.KeyguardManager::class.java)
        val secure = km?.isDeviceSecure == true
        val bm = if (Build.VERSION.SDK_INT >= 30) ctx.getSystemService(BiometricManager::class.java) else null
        val biometrics = bm?.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS
        return jsonOf("available" to (secure && Build.VERSION.SDK_INT >= 29), "deviceSecure" to secure, "biometrics" to biometrics)
    }

    fun prompt(activity: android.app.Activity, title: String, subtitle: String, onResult: (JsonObject) -> Unit) {
        val km = activity.getSystemService(android.app.KeyguardManager::class.java)
        if (km?.isDeviceSecure != true) { onResult(jsonOf("ok" to false, "error" to "no-device-credential")); return }
        val executor = activity.mainExecutor
        val cancel = CancellationSignal()
        try {
            val builder = BiometricPrompt.Builder(activity)
                .setTitle(title)
                .setSubtitle(subtitle)
                .setNegativeButton(Ui.t("취소"), executor) { _, _ -> onResult(jsonOf("ok" to false, "error" to "cancelled")) }
            if (Build.VERSION.SDK_INT >= 30) {
                builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            } else {
                @Suppress("DEPRECATION")
                builder.setDeviceCredentialAllowed(true)
            }
            val prompt = builder.build()
            prompt.authenticate(cancel, executor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) =
                    onResult(jsonOf("ok" to true, "method" to "biometric"))
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) =
                    onResult(jsonOf("ok" to false, "error" to (errString?.toString() ?: "error"), "code" to errorCode))
                override fun onAuthenticationFailed() { /* keep the prompt open: the user may try again */ }
            })
        } catch (e: Exception) {
            onResult(jsonOf("ok" to false, "error" to (e.message ?: e.javaClass.simpleName)))
        }
    }
}
