package com.yonopanel.app

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import java.util.Locale
import kotlin.math.abs

class FloatingOverlayService : Service() {

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    private var regionSelectorView: View? = null
    private var regionParams: WindowManager.LayoutParams? = null

    private var scannerStatusBadge: TextView? = null
    private var detectedCountView: TextView? = null
    private var totalReadView: TextView? = null
    private var lastCompletedView: TextView? = null
    private var ocrErrorView: TextView? = null
    private var cardsContainer: LinearLayout? = null
    private var emptyCardsHint: TextView? = null
    private var startBtn: TextView? = null
    private var stopBtn: TextView? = null

    private var isClosing = false
    private lateinit var repository: ObservedHistoryRepository
    private lateinit var regionStore: ScanRegionStore

    companion object {
        const val CHANNEL_ID = "aviator_overlay_channel"
        const val NOTIFICATION_ID = 4201
        const val ACTION_START = "com.yonopanel.app.ACTION_START_OVERLAY"
        const val ACTION_STOP = "com.yonopanel.app.ACTION_STOP_OVERLAY"
        const val ACTION_REFRESH_FROM_REPO = "com.yonopanel.app.ACTION_REFRESH_OVERLAY_DATA"
        const val ACTION_OPEN_REGION_SELECTOR = "com.yonopanel.app.ACTION_OPEN_REGION_SELECTOR"
        const val ACTION_STATE_CHANGED = "com.yonopanel.app.OVERLAY_STATE_CHANGED"
        const val EXTRA_IS_RUNNING = "extra_is_running"

        @Volatile
        var isRunning: Boolean = false
            private set
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        repository = ObservedHistoryRepository(this)
        regionStore = ScanRegionStore(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopScannerServiceIfActive()
                closeOverlayAndStop()
                return START_NOT_STICKY
            }
            ACTION_REFRESH_FROM_REPO -> {
                bindScannerDashboard()
                return START_STICKY
            }
            ACTION_OPEN_REGION_SELECTOR -> {
                if (Settings.canDrawOverlays(this)) {
                    startForegroundCompat()
                    if (overlayView == null) {
                        showOverlayWindow()
                    }
                    showRegionSelectorWindow()
                    isRunning = true
                    broadcastState(true)
                }
                return START_STICKY
            }
        }

        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(
                this,
                "Grant 'Display over other apps' permission to launch the overlay.",
                Toast.LENGTH_SHORT
            ).show()
            broadcastState(false)
            stopSelf()
            return START_NOT_STICKY
        }

        startForegroundCompat()

        if (overlayView == null) {
            showOverlayWindow()
        } else {
            bindScannerDashboard()
        }

        isRunning = true
        broadcastState(true)
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val view = overlayView ?: return
        val params = layoutParams ?: return
        val wm = windowManager ?: return
        val metrics = resources.displayMetrics
        val maxX = (metrics.widthPixels - view.width).coerceAtLeast(0)
        val maxY = (metrics.heightPixels - view.height).coerceAtLeast(0)
        params.x = params.x.coerceIn(0, maxX)
        params.y = params.y.coerceIn(0, maxY)
        try {
            wm.updateViewLayout(view, params)
        } catch (_: IllegalArgumentException) {
        }
        if (regionSelectorView != null) {
            removeRegionSelectorSafe()
            showRegionSelectorWindow()
        }
    }

    private fun startForegroundCompat() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.overlay_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.overlay_channel_desc)
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openAppIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val stopIntent = Intent(this, FloatingOverlayService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentTitle(getString(R.string.overlay_notif_title))
            .setContentText(getString(R.string.overlay_notif_text))
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openPending)
            .addAction(0, getString(R.string.overlay_action_close), stopPending)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun dp(value: Float): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value,
        resources.displayMetrics
    ).toInt()

    private fun bindScannerDashboard() {
        val scanning = ScreenCaptureOcrService.isScanning
        val detectedCount = repository.getLastDetectedCount()
        val totalRead = repository.getTotalResultsRead()
        val errorText = ScreenCaptureOcrService.lastError.ifBlank { repository.getLastError() }
        val recent = repository.getAll().take(10)
        val lastValue = recent.firstOrNull()?.value

        scannerStatusBadge?.apply {
            if (scanning) {
                text = "● SCANNER ACTIVE"
                setTextColor(Color.parseColor("#4ADE80"))
                background = GradientDrawable().apply {
                    cornerRadius = dp(99f).toFloat()
                    setColor(Color.parseColor("#0B2A17"))
                    setStroke(dp(1f), Color.parseColor("#22C55E"))
                }
            } else {
                text = "○ SCANNER STOPPED"
                setTextColor(Color.parseColor("#D4C2C8"))
                background = GradientDrawable().apply {
                    cornerRadius = dp(99f).toFloat()
                    setColor(Color.parseColor("#211216"))
                    setStroke(dp(1f), Color.parseColor("#4D2731"))
                }
            }
        }

        detectedCountView?.text = detectedCount.toString()
        totalReadView?.text = totalRead.toString()

        lastCompletedView?.apply {
            if (lastValue == null) {
                text = "—"
                setTextColor(Color.parseColor("#E5D8DC"))
            } else {
                val tier = MultiplierOcrEngine.classifyTier(lastValue)
                text = String.format(Locale.US, "%.2fx", lastValue)
                setTextColor(Color.parseColor(tier.textColorHex))
            }
        }

        ocrErrorView?.apply {
            if (errorText.isBlank()) {
                text = "None"
                setTextColor(Color.parseColor("#9A888F"))
            } else {
                text = errorText
                setTextColor(Color.parseColor("#FDA4AF"))
            }
        }

        startBtn?.alpha = if (scanning) 0.55f else 1f
        stopBtn?.alpha = if (scanning) 1f else 0.55f

        val container = cardsContainer ?: return
        container.removeAllViews()
        if (recent.isEmpty()) {
            emptyCardsHint?.visibility = View.VISIBLE
            container.visibility = View.GONE
            return
        }

        emptyCardsHint?.visibility = View.GONE
        container.visibility = View.VISIBLE
        for (rec in recent) {
            val tier = MultiplierOcrEngine.classifyTier(rec.value)
            val card = TextView(this).apply {
                text = String.format(Locale.US, "%.2fx", rec.value)
                textSize = 12f
                typeface = Typeface.MONOSPACE
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor(tier.textColorHex))
                gravity = Gravity.CENTER
                setPadding(dp(10f), dp(5f), dp(10f), dp(5f))
                background = GradientDrawable().apply {
                    cornerRadius = dp(8f).toFloat()
                    setColor(Color.parseColor(tier.bgColorHex))
                    setStroke(dp(1f), Color.parseColor(tier.borderColorHex))
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    marginEnd = dp(6f)
                }
            }
            container.addView(card)
        }
    }

    private fun stopScannerServiceIfActive() {
        if (ScreenCaptureOcrService.isScanning) {
            val stopIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                action = ScreenCaptureOcrService.ACTION_STOP_SCANNING
            }
            try {
                startService(stopIntent)
            } catch (_: Exception) {
            }
        }
    }

    @SuppressLint("InflateParams", "ClickableViewAccessibility")
    private fun showOverlayWindow() {
        val wm = windowManager ?: return
        val view = LayoutInflater.from(this).inflate(R.layout.overlay_floating_card, null)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val metrics = resources.displayMetrics
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (metrics.widthPixels * 0.04f).toInt()
            y = (metrics.heightPixels * 0.28f).toInt()
        }

        scannerStatusBadge = view.findViewById(R.id.overlay_scanner_badge)
        detectedCountView = view.findViewById(R.id.overlay_results_detected)
        totalReadView = view.findViewById(R.id.overlay_total_read)
        lastCompletedView = view.findViewById(R.id.overlay_last_multiplier)
        ocrErrorView = view.findViewById(R.id.overlay_ocr_error)
        cardsContainer = view.findViewById(R.id.overlay_cards_container)
        emptyCardsHint = view.findViewById(R.id.overlay_empty_cards)
        startBtn = view.findViewById(R.id.overlay_start_scan_btn)
        stopBtn = view.findViewById(R.id.overlay_stop_scan_btn)

        bindScannerDashboard()

        view.findViewById<ImageButton>(R.id.overlay_close).setOnClickListener {
            stopScannerServiceIfActive()
            closeOverlayAndStop()
        }

        view.findViewById<ImageButton>(R.id.overlay_area_btn).setOnClickListener {
            if (regionSelectorView != null) {
                removeRegionSelectorSafe()
            } else {
                showRegionSelectorWindow()
            }
        }

        // Real START SCANNING action -> opens MainActivity to request MediaProjection consent
        startBtn?.setOnClickListener {
            if (ScreenCaptureOcrService.isScanning) {
                Toast.makeText(this, "Area scanner is already active.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val scanIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(MainActivity.EXTRA_TRIGGER_SCAN, true)
            }
            startActivity(scanIntent)
        }

        // Real STOP SCANNING action -> stops ScreenCaptureOcrService immediately
        stopBtn?.setOnClickListener {
            val stopIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                action = ScreenCaptureOcrService.ACTION_STOP_SCANNING
            }
            startService(stopIntent)
            bindScannerDashboard()
        }

        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var moved = false

        val dragRoot = view.findViewById<View>(R.id.overlay_drag_root)
        dragRoot.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - initialTouchX
                    val dy = event.rawY - initialTouchY
                    if (abs(dx) > 6f || abs(dy) > 6f) {
                        moved = true
                    }
                    if (moved) {
                        val maxX = (metrics.widthPixels - view.width).coerceAtLeast(0)
                        val maxY = (metrics.heightPixels - view.height).coerceAtLeast(0)
                        params.x = (initialX + dx.toInt()).coerceIn(0, maxX)
                        params.y = (initialY + dy.toInt()).coerceIn(0, maxY)
                        try {
                            wm.updateViewLayout(view, params)
                        } catch (_: IllegalArgumentException) {
                        }
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> moved
                else -> false
            }
        }

        view.alpha = 0f
        view.scaleX = 0.92f
        view.scaleY = 0.92f

        try {
            wm.addView(view, params)
            overlayView = view
            layoutParams = params
            view.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(200L)
                .setInterpolator(DecelerateInterpolator())
                .start()
        } catch (_: Exception) {
            Toast.makeText(this, "Could not display overlay window.", Toast.LENGTH_SHORT).show()
            broadcastState(false)
            stopSelf()
        }
    }

    /**
     * Native draggable + resizable ROI frame overlaid on top of the game screen.
     * Lets the user align the exact recent multiplier history area for any Android resolution.
     */
    @SuppressLint("InflateParams", "ClickableViewAccessibility")
    private fun showRegionSelectorWindow() {
        val wm = windowManager ?: return
        removeRegionSelectorSafe()

        val selector = LayoutInflater.from(this).inflate(R.layout.overlay_region_selector, null)
        val metrics = resources.displayMetrics
        val sw = metrics.widthPixels.coerceAtLeast(1)
        val sh = metrics.heightPixels.coerceAtLeast(1)
        val rect = regionStore.getRegion().toPixelRect(sw, sh)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val minW = (sw * ScanRegion.MIN_WIDTH_PCT).toInt().coerceAtLeast(dp(110f))
        val minH = (sh * ScanRegion.MIN_HEIGHT_PCT).toInt().coerceAtLeast(dp(44f))

        val params = WindowManager.LayoutParams(
            rect.width().coerceIn(minW, sw),
            rect.height().coerceIn(minH, (sh * 0.50f).toInt().coerceAtLeast(minH)),
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = rect.left.coerceIn(0, (sw - width).coerceAtLeast(0))
            y = rect.top.coerceIn(0, (sh - height).coerceAtLeast(0))
        }

        val dimLabel = selector.findViewById<TextView>(R.id.region_label)
        fun updateLabel() {
            val lPct = (params.x * 100f / sw).toInt()
            val tPct = (params.y * 100f / sh).toInt()
            val wPct = (params.width * 100f / sw).toInt()
            val hPct = (params.height * 100f / sh).toInt()
            dimLabel.text = "SCAN AREA · ${wPct}%×${hPct}% @ (${lPct}%, ${tPct}%)"
        }
        updateLabel()

        // Drag entire ROI box to reposition
        var dragX = 0
        var dragY = 0
        var touchX = 0f
        var touchY = 0f
        val frameRoot = selector.findViewById<View>(R.id.region_frame_root)
        frameRoot.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    dragX = params.x
                    dragY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val nx = (dragX + (event.rawX - touchX).toInt()).coerceIn(0, (sw - params.width).coerceAtLeast(0))
                    val ny = (dragY + (event.rawY - touchY).toInt()).coerceIn(0, (sh - params.height).coerceAtLeast(0))
                    params.x = nx
                    params.y = ny
                    updateLabel()
                    try {
                        wm.updateViewLayout(selector, params)
                    } catch (_: IllegalArgumentException) {
                    }
                    true
                }
                else -> false
            }
        }

        // Drag bottom-right corner handle to resize width & height
        var baseW = 0
        var baseH = 0
        var resTouchX = 0f
        var resTouchY = 0f
        val resizeHandle = selector.findViewById<View>(R.id.region_resize_handle)
        resizeHandle.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    baseW = params.width
                    baseH = params.height
                    resTouchX = event.rawX
                    resTouchY = event.rawY
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val maxW = (sw - params.x).coerceAtLeast(minW)
                    val maxH = minOf((sh - params.y), (sh * 0.50f).toInt()).coerceAtLeast(minH)
                    params.width = (baseW + (event.rawX - resTouchX).toInt()).coerceIn(minW, maxW)
                    params.height = (baseH + (event.rawY - resTouchY).toInt()).coerceIn(minH, maxH)
                    updateLabel()
                    try {
                        wm.updateViewLayout(selector, params)
                    } catch (_: IllegalArgumentException) {
                    }
                    true
                }
                else -> false
            }
        }

        selector.findViewById<TextView>(R.id.region_save_btn).setOnClickListener {
            val saved = regionStore.saveRegion(
                ScanRegion(
                    leftPct = params.x.toFloat() / sw,
                    topPct = params.y.toFloat() / sh,
                    widthPct = params.width.toFloat() / sw,
                    heightPct = params.height.toFloat() / sh
                )
            )
            Toast.makeText(
                this,
                "Saved scan area (${(saved.widthPct * 100).toInt()}%×${(saved.heightPct * 100).toInt()}%).",
                Toast.LENGTH_SHORT
            ).show()
            removeRegionSelectorSafe()

            // Notify active scanner immediately so the next OCR tick uses the new ROI
            if (ScreenCaptureOcrService.isScanning) {
                val updateIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                    action = ScreenCaptureOcrService.ACTION_UPDATE_REGION
                }
                startService(updateIntent)
            }
            broadcastState(true)
        }

        selector.findViewById<TextView>(R.id.region_cancel_btn).setOnClickListener {
            removeRegionSelectorSafe()
        }

        try {
            wm.addView(selector, params)
            regionSelectorView = selector
            regionParams = params
        } catch (_: Exception) {
            Toast.makeText(this, "Could not open scan region selector.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun removeRegionSelectorSafe() {
        val sel = regionSelectorView ?: return
        try {
            windowManager?.removeView(sel)
        } catch (_: IllegalArgumentException) {
        }
        regionSelectorView = null
        regionParams = null
    }

    private fun closeOverlayAndStop() {
        if (isClosing) return
        isClosing = true
        removeRegionSelectorSafe()
        val view = overlayView
        if (view != null) {
            view.animate().cancel()
            view.animate()
                .alpha(0f)
                .scaleX(0.88f)
                .scaleY(0.88f)
                .setDuration(140L)
                .withEndAction {
                    detachViewSafe()
                    stopForegroundCompat()
                    isRunning = false
                    broadcastState(false)
                    stopSelf()
                }
                .start()
        } else {
            stopForegroundCompat()
            isRunning = false
            broadcastState(false)
            stopSelf()
        }
    }

    private fun stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
    }

    private fun detachViewSafe() {
        removeRegionSelectorSafe()
        val view = overlayView ?: return
        try {
            windowManager?.removeView(view)
        } catch (_: IllegalArgumentException) {
        }
        overlayView = null
        scannerStatusBadge = null
        detectedCountView = null
        totalReadView = null
        lastCompletedView = null
        ocrErrorView = null
        cardsContainer = null
        emptyCardsHint = null
        startBtn = null
        stopBtn = null
    }

    private fun broadcastState(running: Boolean) {
        val intent = Intent(ACTION_STATE_CHANGED).apply {
            setPackage(packageName)
            putExtra(EXTRA_IS_RUNNING, running)
        }
        sendBroadcast(intent)
    }

    override fun onDestroy() {
        overlayView?.animate()?.cancel()
        detachViewSafe()
        isRunning = false
        broadcastState(false)
        super.onDestroy()
    }
}
