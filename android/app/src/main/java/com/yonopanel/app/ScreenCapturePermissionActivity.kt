package com.yonopanel.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat

/**
 * Transparent, zero-UI Activity used ONLY to launch Android's required MediaProjection
 * consent dialog from the floating overlay without ever opening MainActivity.
 * Finishes immediately after forwarding the consent result to ScreenCaptureOcrService.
 */
class ScreenCapturePermissionActivity : ComponentActivity() {

    private var launched = false

    private val captureConsentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val startIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                action = ScreenCaptureOcrService.ACTION_START_SCANNING
                putExtra(ScreenCaptureOcrService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureOcrService.EXTRA_RESULT_DATA, result.data)
            }
            ContextCompat.startForegroundService(this, startIntent)
        } else {
            val repo = ObservedHistoryRepository(this)
            val msg = "Screen capture permission denied. No colour generated."
            repo.setLastError(msg)
            repo.setLastReadStatus("NO RESULT")
            repo.saveLastStatus("denied", msg, 0)
            val refreshIntent = Intent(this, FloatingOverlayService::class.java).apply {
                action = FloatingOverlayService.ACTION_REFRESH_FROM_REPO
            }
            try {
                startService(refreshIntent)
            } catch (_: Exception) {
            }
        }
        finishWithoutAnimation()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null || launched) {
            return
        }
        launched = true

        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mgr == null) {
            val repo = ObservedHistoryRepository(this)
            repo.setLastError("MediaProjection unavailable on this device.")
            repo.setLastReadStatus("UNREADABLE")
            finishWithoutAnimation()
            return
        }

        try {
            captureConsentLauncher.launch(mgr.createScreenCaptureIntent())
        } catch (ex: Exception) {
            val repo = ObservedHistoryRepository(this)
            repo.setLastError("Could not request screen capture permission.")
            repo.setLastReadStatus("UNREADABLE")
            finishWithoutAnimation()
        }
    }

    @Suppress("DEPRECATION")
    private fun finishWithoutAnimation() {
        finish()
        overridePendingTransition(0, 0)
    }
}
