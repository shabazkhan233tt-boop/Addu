package com.yonopanel.app

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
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
    private var bgHandler: Handler? = null
    private var ocrInFlight = false
    private var scanLoopActive = false
    private var consecutiveEmptyCount = 0

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var repository: ObservedHistoryRepository
    private lateinit var regionStore: ScanRegionStore

    private val scanTickRunnable = object : Runnable {
        override fun run() {
            if (!scanLoopActive) return
            if (!ocrInFlight) {
                captureAndAnalyzeRoi()
            }
            bgHandler?.postDelayed(this, SCAN_INTERVAL_MS)
        }
    }

    companion object {
        const val CHANNEL_ID = "aviator_capture_channel"
        const val NOTIFICATION_ID = 4202
        const val SCAN_INTERVAL_MS = 1400L

        const val ACTION_START_SCANNING = "com.yonopanel.app.ACTION_START_AREA_SCANNER"
        const val ACTION_RESUME_SCANNING = "com.yonopanel.app.ACTION_RESUME_AREA_SCANNER"
        const val ACTION_STOP_SCANNING = "com.yonopanel.app.ACTION_STOP_AREA_SCANNER"
        const val ACTION_RELEASE_AND_STOP = "com.yonopanel.app.ACTION_RELEASE_AREA_SCANNER"
        const val ACTION_UPDATE_REGION = "com.yonopanel.app.ACTION_UPDATE_SCAN_REGION"

        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"

        const val ACTION_OCR_COMPLETED = "com.yonopanel.app.OCR_COMPLETED"
        const val EXTRA_OCR_STATUS = "extra_ocr_status"
        const val EXTRA_OCR_MESSAGE = "extra_ocr_message"
        const val EXTRA_OCR_COUNT = "extra_ocr_count"

        @Volatile
        var isScanning: Boolean = false
            private set

        @Volatile
        var hasProjectionSession: Boolean = false
            private set

        @Volatile
        var lastError: String = ""
            private set
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        repository = ObservedHistoryRepository(this)
        regionStore = ScanRegionStore(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_SCANNING -> {
                // Pause scanning loop while keeping MediaProjection session ready so next START
                // resumes instantaneously directly in the Service with zero Activity popup.
                pauseScanningLoop()
                return START_STICKY
            }
            ACTION_RELEASE_AND_STOP -> {
                stopAndReleaseAll("stopped", "Colour analysis scanner closed.")
                return START_NOT_STICKY
            }
            ACTION_RESUME_SCANNING -> {
                if (mediaProjection != null && imageReader != null) {
                    resumeScanningLoop()
                    return START_STICKY
                }
                // Session lost; tell caller gracefully
                stopAndReleaseAll("error", "Capture session ended. Tap START to grant access again.")
                return START_NOT_STICKY
            }
            ACTION_UPDATE_REGION -> {
                notifyOverlayRefresh()
                publishResult("region_updated", "Scan area updated.", repository.getLastDetectedCount())
                return if (hasProjectionSession) START_STICKY else START_NOT_STICKY
            }
        }

        // Android 14+ requires startForeground with mediaProjection type BEFORE getMediaProjection()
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
            val msg = "Screen capture permission denied. No colour generated."
            lastError = msg
            repository.setLastError(msg)
            repository.setLastReadStatus("NO RESULT")
            stopAndReleaseAll("denied", msg)
            return START_NOT_STICKY
        }

        startContinuousRoiScanner(resultCode, data)
        return START_STICKY
    }

    private fun startContinuousRoiScanner(resultCode: Int, data: Intent) {
        releaseCaptureResources()

        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mgr == null) {
            val msg = "MediaProjectionManager unavailable."
            lastError = msg
            repository.setLastError(msg)
            repository.setLastReadStatus("UNREADABLE")
            stopAndReleaseAll("error", msg)
            return
        }

        val projection = try {
            mgr.getMediaProjection(resultCode, data)
        } catch (_: SecurityException) {
            val msg = "Screen capture denied by Android security policy."
            lastError = msg
            repository.setLastError(msg)
            repository.setLastReadStatus("UNREADABLE")
            stopAndReleaseAll("error", msg)
            return
        }

        if (projection == null) {
            val msg = "Could not start MediaProjection session."
            lastError = msg
            repository.setLastError(msg)
            repository.setLastReadStatus("UNREADABLE")
            stopAndReleaseAll("error", msg)
            return
        }

        mediaProjection = projection
        hasProjectionSession = true
        lastError = ""
        repository.setLastError("")
        consecutiveEmptyCount = 0

        // Use FULL real physical screen dimensions so ImageReader matches the ROI overlay 1:1
        val realSize = ScanRegion.getRealScreenSize(this)
        val width = realSize.x
        val height = realSize.y
        val density = resources.displayMetrics.densityDpi

        val thread = HandlerThread("YonoColourScannerThread").apply { start() }
        handlerThread = thread
        val handler = Handler(thread.looper)
        bgHandler = handler

        projection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                hasProjectionSession = false
                if (scanLoopActive || isScanning) {
                    val msg = "Screen capture stopped by system."
                    lastError = msg
                    repository.setLastError(msg)
                    repository.setLastReadStatus("NO RESULT")
                    stopAndReleaseAll("stopped", msg)
                }
            }
        }, handler)

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        imageReader = reader

        virtualDisplay = projection.createVirtualDisplay(
            "YonoPanelColourScanner",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            handler
        )

        scanLoopActive = true
        isScanning = true
        ocrInFlight = false
        repository.setLastReadStatus("SCANNING")
        publishResult("scanning", "Scanning recent multiplier area...", 0)
        notifyOverlayRefresh()

        handler.postDelayed(scanTickRunnable, 350L)
    }

    private fun resumeScanningLoop() {
        val handler = bgHandler ?: return
        handler.removeCallbacks(scanTickRunnable)
        scanLoopActive = true
        isScanning = true
        ocrInFlight = false
        consecutiveEmptyCount = 0
        lastError = ""
        repository.setLastError("")
        repository.setLastReadStatus("SCANNING")
        publishResult("scanning", "Scanning recent multiplier area...", repository.getLastDetectedCount())
        notifyOverlayRefresh()
        handler.postDelayed(scanTickRunnable, 150L)
    }

    private fun pauseScanningLoop() {
        scanLoopActive = false
        isScanning = false
        ocrInFlight = false
        bgHandler?.removeCallbacks(scanTickRunnable)
        publishResult("paused", "Scanner paused.", repository.getLastDetectedCount())
        notifyOverlayRefresh()
    }

    private fun captureAndAnalyzeRoi() {
        val reader = imageReader ?: return
        if (!scanLoopActive) return

        val image = try {
            reader.acquireLatestImage()
        } catch (_: Exception) {
            null
        } ?: return

        val roiBitmap = try {
            val imgW = image.width.coerceAtLeast(1)
            val imgH = image.height.coerceAtLeast(1)
            val plane = image.planes[0]
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val rowPadding = rowStride - pixelStride * imgW

            val padded = Bitmap.createBitmap(
                imgW + rowPadding / pixelStride,
                imgH,
                Bitmap.Config.ARGB_8888
            )
            padded.copyPixelsFromBuffer(buffer)

            val rect = regionStore.getRegion().toPixelRect(imgW, imgH)
            val safeW = rect.width().coerceAtLeast(1).coerceAtMost(padded.width - rect.left)
            val safeH = rect.height().coerceAtLeast(1).coerceAtMost(padded.height - rect.top)
            val cropped = Bitmap.createBitmap(padded, rect.left, rect.top, safeW, safeH)
            if (cropped !== padded) padded.recycle()
            cropped
        } catch (_: Exception) {
            null
        } finally {
            image.close()
        }

        if (roiBitmap == null) {
            val msg = "Could not crop scan area."
            lastError = msg
            repository.setLastError(msg)
            repository.setLastReadStatus("UNREADABLE")
            repository.setLastDetectedCount(0)
            publishResult("error", msg, 0)
            notifyOverlayRefresh()
            return
        }

        ocrInFlight = true
        MultiplierOcrEngine.analyzeBitmap(roiBitmap, "media-projection-roi") { result ->
            if (!roiBitmap.isRecycled) {
                roiBitmap.recycle()
            }
            ocrInFlight = false
            if (!scanLoopActive) return@analyzeBitmap

            when (result) {
                is OcrExtractionResult.Success -> {
                    consecutiveEmptyCount = 0
                    val sync = repository.syncScannedStrip(result.items, "media-projection-roi")
                    lastError = ""
                    repository.setLastReadStatus("RESULT READ")
                    val msg = if (sync.addedCount > 0) {
                        "New result read and classified."
                    } else {
                        "Result read (unchanged — duplicate skipped)."
                    }
                    publishResult("success", msg, sync.detectedCount)
                    notifyOverlayRefresh()
                }
                is OcrExtractionResult.NoMultipliersFound -> {
                    consecutiveEmptyCount++
                    repository.setLastDetectedCount(0)
                    if (consecutiveEmptyCount >= 2) {
                        val msg = "Unreadable area. Adjust scan box over history strip."
                        lastError = msg
                        repository.setLastError(msg)
                        repository.setLastReadStatus("NO RESULT")
                        publishResult("empty", msg, 0)
                    } else {
                        repository.setLastReadStatus("SCANNING")
                        publishResult("scanning", "Waiting for completed result...", 0)
                    }
                    notifyOverlayRefresh()
                }
                is OcrExtractionResult.Failure -> {
                    lastError = result.message
                    repository.setLastDetectedCount(0)
                    repository.setLastError(result.message)
                    repository.setLastReadStatus("UNREADABLE")
                    publishResult("error", result.message, 0)
                    notifyOverlayRefresh()
                }
            }
        }
    }

    private fun stopAndReleaseAll(status: String, message: String) {
        scanLoopActive = false
        isScanning = false
        hasProjectionSession = false
        ocrInFlight = false
        bgHandler?.removeCallbacks(scanTickRunnable)
        releaseCaptureResources()
        publishResult(status, message, repository.getLastDetectedCount())
        notifyOverlayRefresh()
        stopSelfSafely()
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
        }
    }

    private fun notifyOverlayRefresh() {
        mainHandler.post {
            if (FloatingOverlayService.isRunning) {
                val updateIntent = Intent(this, FloatingOverlayService::class.java).apply {
                    action = FloatingOverlayService.ACTION_REFRESH_FROM_REPO
                }
                try {
                    startService(updateIntent)
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun releaseCaptureResources() {
        bgHandler?.removeCallbacksAndMessages(null)
        bgHandler = null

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
        hasProjectionSession = false

        handlerThread?.quitSafely()
        handlerThread = null
    }

    private fun startForegroundCompat() {
        val stopIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
            action = ACTION_RELEASE_AND_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            10,
            stopIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentTitle(getString(R.string.capture_notif_title))
            .setContentText(getString(R.string.capture_notif_text))
            .setOngoing(true)
            .setSilent(true)
            .addAction(0, getString(R.string.overlay_action_stop_scan), stopPending)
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
        scanLoopActive = false
        isScanning = false
        releaseCaptureResources()
        super.onDestroy()
    }
}
