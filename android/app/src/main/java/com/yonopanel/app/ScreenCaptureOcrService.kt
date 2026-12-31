package com.yonopanel.app

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat

class ScreenCaptureOcrService : Service() {

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var handlerThread: HandlerThread? = null
    private var captureHandled = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var repository: ObservedHistoryRepository

    companion object {
        const val CHANNEL_ID = "aviator_capture_channel"
        const val NOTIFICATION_ID = 4202
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"
        const val ACTION_OCR_COMPLETED = "com.yonopanel.app.OCR_COMPLETED"
        const val EXTRA_OCR_STATUS = "extra_ocr_status"
        const val EXTRA_OCR_MESSAGE = "extra_ocr_message"
        const val EXTRA_OCR_COUNT = "extra_ocr_count"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        repository = ObservedHistoryRepository(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundCompat()

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        @Suppress("DEPRECATION")
        val data = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        }

        if (resultCode != Activity.RESULT_OK || data == null) {
            publishResult("error", "Screen capture permission was not granted.", 0)
            stopSelfSafely()
            return START_NOT_STICKY
        }

        captureSingleFrame(resultCode, data)
        return START_NOT_STICKY
    }

    private fun captureSingleFrame(resultCode: Int, data: Intent) {
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mgr == null) {
            publishResult("error", "MediaProjectionManager is unavailable on this device.", 0)
            stopSelfSafely()
            return
        }

        val projection = try {
            mgr.getMediaProjection(resultCode, data)
        } catch (ex: SecurityException) {
            publishResult("error", "Screen capture denied by Android security policy.", 0)
            stopSelfSafely()
            return
        }

        if (projection == null) {
            publishResult("error", "Could not acquire MediaProjection session.", 0)
            stopSelfSafely()
            return
        }

        mediaProjection = projection
        captureHandled = false

        val metrics = resources.displayMetrics
        val width = metrics.widthPixels.coerceAtLeast(1)
        val height = metrics.heightPixels.coerceAtLeast(1)
        val density = metrics.densityDpi

        val thread = HandlerThread("AviatorCaptureThread").apply { start() }
        handlerThread = thread
        val bgHandler = Handler(thread.looper)

        projection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                if (!captureHandled) {
                    publishResult("error", "Screen capture stopped before a frame was read.", 0)
                }
                releaseCaptureResources()
            }
        }, bgHandler)

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        imageReader = reader

        // Timeout guard so the service never hangs waiting for a blank frame
        bgHandler.postDelayed({
            if (!captureHandled) {
                captureHandled = true
                publishResult("error", "Timed out waiting for a visible screen frame.", 0)
                releaseCaptureResources()
                stopSelfSafely()
            }
        }, 5000L)

        reader.setOnImageAvailableListener({ ir ->
            if (captureHandled) return@setOnImageAvailableListener
            val image = try {
                ir.acquireLatestImage()
            } catch (_: Exception) {
                null
            } ?: return@setOnImageAvailableListener

            captureHandled = true
            val bitmap = try {
                val plane = image.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * width
                val padded = Bitmap.createBitmap(
                    width + rowPadding / pixelStride,
                    height,
                    Bitmap.Config.ARGB_8888
                )
                padded.copyPixelsFromBuffer(buffer)
                val cropped = Bitmap.createBitmap(padded, 0, 0, width, height)
                if (cropped !== padded) padded.recycle()
                cropped
            } catch (ex: Exception) {
                null
            } finally {
                image.close()
            }

            releaseCaptureResources()

            if (bitmap == null) {
                publishResult("error", "Failed to read pixel buffer from captured frame.", 0)
                stopSelfSafely()
                return@setOnImageAvailableListener
            }

            // Run real on-device ML Kit OCR — never fabricate fake results
            MultiplierOcrEngine.analyzeBitmap(bitmap, "media-projection") { result ->
                if (!bitmap.isRecycled) {
                    bitmap.recycle()
                }
                when (result) {
                    is OcrExtractionResult.Success -> {
                        val savedCount = repository.addVerifiedBatch(result.items, "media-projection")
                        publishResult(
                            "success",
                            "Extracted and saved $savedCount verified multiplier${if (savedCount == 1) "" else "s"} from screen frame.",
                            savedCount
                        )
                    }
                    is OcrExtractionResult.NoMultipliersFound -> {
                        publishResult("empty", result.message, 0)
                    }
                    is OcrExtractionResult.Failure -> {
                        publishResult("error", result.message, 0)
                    }
                }
                stopSelfSafely()
            }
        }, bgHandler)

        virtualDisplay = projection.createVirtualDisplay(
            "AviatorOcrCapture",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            bgHandler
        )
    }

    private fun publishResult(status: String, message: String, count: Int) {
        repository.saveLastStatus(status, message, count)
        mainHandler.post {
            val doneIntent = Intent(ACTION_OCR_COMPLETED).apply {
                setPackage(packageName)
                putExtra(EXTRA_OCR_STATUS, status)
                putExtra(EXTRA_OCR_MESSAGE, message)
                putExtra(EXTRA_OCR_COUNT, count)
            }
            sendBroadcast(doneIntent)

            // Push real updated stats to floating overlay if currently running
            if (FloatingOverlayService.isRunning) {
                val updateIntent = Intent(this, FloatingOverlayService::class.java).apply {
                    action = FloatingOverlayService.ACTION_REFRESH_FROM_REPO
                }
                startService(updateIntent)
            }
        }
    }

    private fun releaseCaptureResources() {
        try {
            virtualDisplay?.release()
        } catch (_: Exception) {
        }
        virtualDisplay = null

        try {
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null

        try {
            mediaProjection?.stop()
        } catch (_: Exception) {
        }
        mediaProjection = null

        handlerThread?.quitSafely()
        handlerThread = null
    }

    private fun startForegroundCompat() {
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentTitle(getString(R.string.capture_notif_title))
            .setContentText(getString(R.string.capture_notif_text))
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun stopSelfSafely() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.capture_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        releaseCaptureResources()
        super.onDestroy()
    }
}
