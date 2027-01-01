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
import kotlin.math.abs

class FloatingOverlayService : Service() {

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    private var regionSelectorView: View? = null
    private var regionParams: WindowManager.LayoutParams? = null

    private var scanningStatusView: TextView? = null
    private var resultStatusView: TextView? = null
    private var heroColourBox: LinearLayout? = null
    private var heroColourText: TextView? = null
    private var followUpColourText: TextView? = null
    private var errorTextView: TextView? = null
    private var colourCardsContainer: LinearLayout? = null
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
                releaseScannerCompletely()
                closeOverlayAndStop()
                return START_NOT_STICKY
            }
            ACTION_REFRESH_FROM_REPO -> {
                bindColourDashboard()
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
            bindColourDashboard()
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
        val realSize = ScanRegion.getRealScreenSize(this)
        val maxX = (realSize.x - view.width).coerceAtLeast(0)
        val maxY = (realSize.y - view.height).coerceAtLeast(0)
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

    /**
     * Binds ONLY colour names (LIGHT BLUE / PURPLE / PINK) — NEVER displays multiplier numbers.
     */
    private fun bindColourDashboard() {
        val scanning = ScreenCaptureOcrService.isScanning
        val readStatus = repository.getLastReadStatus()
        val errorText = ScreenCaptureOcrService.lastError.ifBlank { repository.getLastError() }
        val recent = repository.getAll().take(6)
        val latestTier = recent.firstOrNull()?.let { MultiplierOcrEngine.classifyTier(it.value) }

        // 1. SCANNING status pill
        scanningStatusView?.apply {
            if (scanning) {
                text = "● SCANNING"
                setTextColor(Color.parseColor("#4ADE80"))
                background = GradientDrawable().apply {
                    cornerRadius = dp(99f).toFloat()
                    setColor(Color.parseColor("#0B2A17"))
                    setStroke(dp(1f), Color.parseColor("#22C55E"))
                }
            } else {
                text = "○ STOPPED"
                setTextColor(Color.parseColor("#D4C2C8"))
                background = GradientDrawable().apply {
                    cornerRadius = dp(99f).toFloat()
                    setColor(Color.parseColor("#211216"))
                    setStroke(dp(1f), Color.parseColor("#4D2731"))
                }
            }
        }

        // 2. RESULT READ status pill
        resultStatusView?.apply {
            text = readStatus
            when (readStatus) {
                "RESULT READ" -> {
                    setTextColor(Color.parseColor("#F4F5F7"))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(99f).toFloat()
                        setColor(Color.parseColor("#182132"))
                        setStroke(dp(1f), Color.parseColor("#38BDF8"))
                    }
                }
                "UNREADABLE", "NO RESULT" -> {
                    setTextColor(Color.parseColor("#FDA4AF"))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(99f).toFloat()
                        setColor(Color.parseColor("#261015"))
                        setStroke(dp(1f), Color.parseColor("#7F1D2E"))
                    }
                }
                else -> {
                    setTextColor(Color.parseColor("#B8A3AA"))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(99f).toFloat()
                        setColor(Color.parseColor("#1B1216"))
                        setStroke(dp(1f), Color.parseColor("#3D2129"))
                    }
                }
            }
        }

        // 3. Large premium coloured text (ONLY colour name — NEVER a number, NEVER fabricated)
        val followUp = repository.computeHistoricalFollowUp(repository.getAll())
        if (latestTier == null || (readStatus == "NO RESULT" && recent.isEmpty())) {
            heroColourText?.apply {
                text = "—"
                setTextColor(Color.parseColor("#9A888F"))
            }
            heroColourBox?.background = GradientDrawable().apply {
                cornerRadius = dp(12f).toFloat()
                setColor(Color.parseColor("#140D11"))
                setStroke(dp(1f), Color.parseColor("#3D2129"))
            }
        } else {
            heroColourText?.apply {
                text = latestTier.label
                setTextColor(Color.parseColor(latestTier.textColorHex))
            }
            heroColourBox?.background = GradientDrawable().apply {
                cornerRadius = dp(12f).toFloat()
                setColor(Color.parseColor(latestTier.bgColorHex))
                setStroke(dp(1.5f), Color.parseColor(latestTier.borderColorHex))
            }
        }

        // 3b. Factual historical follow-up colour from oldest-to-newest OCR history
        followUpColourText?.apply {
            val top = followUp.topFollowUpTier
            when {
                top != null -> {
                    text = top.label
                    setTextColor(Color.parseColor(top.textColorHex))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(8f).toFloat()
                        setColor(Color.parseColor(top.bgColorHex))
                        setStroke(dp(1f), Color.parseColor(top.borderColorHex))
                    }
                }
                followUp.isTie -> {
                    text = "TIED"
                    setTextColor(Color.parseColor("#E5D8DC"))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(8f).toFloat()
                        setColor(Color.parseColor("#1B1216"))
                        setStroke(dp(1f), Color.parseColor("#4D2731"))
                    }
                }
                else -> {
                    text = "NO DATA"
                    setTextColor(Color.parseColor("#9A888F"))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(8f).toFloat()
                        setColor(Color.parseColor("#140D11"))
                        setStroke(dp(1f), Color.parseColor("#3D2129"))
                    }
                }
            }
        }

        errorTextView?.apply {
            if (errorText.isBlank()) {
                visibility = View.GONE
            } else {
                visibility = View.VISIBLE
                text = errorText
            }
        }

        startBtn?.alpha = if (scanning) 0.50f else 1f
        stopBtn?.alpha = if (scanning) 1f else 0.50f

        // 4. Recent colour history chips (ONLY colour names, zero numbers)
        val container = colourCardsContainer ?: return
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
            val chip = TextView(this).apply {
                text = tier.label
                textSize = 9f
                typeface = Typeface.DEFAULT_BOLD
                letterSpacing = 0.04f
                setTextColor(Color.parseColor(tier.textColorHex))
                gravity = Gravity.CENTER
                setPadding(dp(8f), dp(4f), dp(8f), dp(4f))
                background = GradientDrawable().apply {
                    cornerRadius = dp(7f).toFloat()
                    setColor(Color.parseColor(tier.bgColorHex))
                    setStroke(dp(1f), Color.parseColor(tier.borderColorHex))
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    marginEnd = dp(5f)
                }
            }
            container.addView(chip)
        }
    }

    private fun releaseScannerCompletely() {
        val stopIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
            action = ScreenCaptureOcrService.ACTION_RELEASE_AND_STOP
        }
        try {
            startService(stopIntent)
        } catch (_: Exception) {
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

        val realSize = ScanRegion.getRealScreenSize(this)
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (realSize.x * 0.05f).toInt()
            y = (realSize.y * 0.28f).toInt()
        }

        scanningStatusView = view.findViewById(R.id.overlay_scanning_status)
        resultStatusView = view.findViewById(R.id.overlay_result_status)
        heroColourBox = view.findViewById(R.id.overlay_hero_box)
        heroColourText = view.findViewById(R.id.overlay_colour_name)
        followUpColourText = view.findViewById(R.id.overlay_followup_colour)
        errorTextView = view.findViewById(R.id.overlay_ocr_error)
        colourCardsContainer = view.findViewById(R.id.overlay_cards_container)
        emptyCardsHint = view.findViewById(R.id.overlay_empty_cards)
        startBtn = view.findViewById(R.id.overlay_start_scan_btn)
        stopBtn = view.findViewById(R.id.overlay_stop_scan_btn)

        bindColourDashboard()

        view.findViewById<ImageButton>(R.id.overlay_close).setOnClickListener {
            releaseScannerCompletely()
            closeOverlayAndStop()
        }

        view.findViewById<ImageButton>(R.id.overlay_area_btn).setOnClickListener {
            if (regionSelectorView != null) {
                removeRegionSelectorSafe()
            } else {
                showRegionSelectorWindow()
            }
        }

        // START: resumes directly inside ScreenCaptureOcrService when session exists,
        // or opens the transparent zero-UI ScreenCapturePermissionActivity on first run.
        // NEVER opens MainActivity!
        startBtn?.setOnClickListener {
            if (ScreenCaptureOcrService.isScanning) {
                return@setOnClickListener
            }
            if (ScreenCaptureOcrService.hasProjectionSession) {
                val resumeIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                    action = ScreenCaptureOcrService.ACTION_RESUME_SCANNING
                }
                startService(resumeIntent)
            } else {
                val consentIntent = Intent(this, ScreenCapturePermissionActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION
                }
                startActivity(consentIntent)
            }
        }

        // STOP: pauses OCR loop immediately while keeping projection warm for zero-popup resume
        stopBtn?.setOnClickListener {
            if (!ScreenCaptureOcrService.isScanning) {
                return@setOnClickListener
            }
            val pauseIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                action = ScreenCaptureOcrService.ACTION_STOP_SCANNING
            }
            startService(pauseIntent)
            bindColourDashboard()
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
                        val maxX = (realSize.x - view.width).coerceAtLeast(0)
                        val maxY = (realSize.y - view.height).coerceAtLeast(0)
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
                .setDuration(180L)
                .setInterpolator(DecelerateInterpolator())
                .start()
        } catch (_: Exception) {
            Toast.makeText(this, "Could not display overlay window.", Toast.LENGTH_SHORT).show()
            broadcastState(false)
            stopSelf()
        }
    }

    /**
     * Full-screen coordinate-accurate draggable/resizable ROI frame matching ImageReader 1:1.
     */
    @SuppressLint("InflateParams", "ClickableViewAccessibility")
    private fun showRegionSelectorWindow() {
        val wm = windowManager ?: return
        removeRegionSelectorSafe()

        val selector = LayoutInflater.from(this).inflate(R.layout.overlay_region_selector, null)
        val realSize = ScanRegion.getRealScreenSize(this)
        val sw = realSize.x
        val sh = realSize.y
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
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = rect.left.coerceIn(0, (sw - width).coerceAtLeast(0))
            y = rect.top.coerceIn(0, (sh - height).coerceAtLeast(0))
        }

        val dimLabel = selector.findViewById<TextView>(R.id.region_label)
        fun updateLabel() {
            val wPct = (params.width * 100f / sw).toInt()
            val hPct = (params.height * 100f / sh).toInt()
            dimLabel.text = "AREA ${wPct}%×${hPct}%"
        }
        updateLabel()

        fun applyPreset(topPct: Float, heightPct: Float) {
            params.x = (sw * 0.03f).toInt()
            params.width = (sw * 0.94f).toInt().coerceIn(minW, sw)
            params.y = (sh * topPct).toInt().coerceIn(0, sh - minH)
            params.height = (sh * heightPct).toInt().coerceIn(minH, sh - params.y)
            updateLabel()
            try {
                wm.updateViewLayout(selector, params)
            } catch (_: IllegalArgumentException) {
            }
        }

        selector.findViewById<TextView>(R.id.region_preset_top).setOnClickListener {
            applyPreset(0.14f, 0.07f)
        }
        selector.findViewById<TextView>(R.id.region_preset_mid).setOnClickListener {
            applyPreset(0.24f, 0.08f)
        }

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

        var baseW = 0
        var baseH = 0
        var resTouchX = 0f
        var resTouchY = 0f
        selector.findViewById<View>(R.id.region_resize_handle).setOnTouchListener { _, event ->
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
            regionStore.saveRegion(
                ScanRegion(
                    leftPct = params.x.toFloat() / sw,
                    topPct = params.y.toFloat() / sh,
                    widthPct = params.width.toFloat() / sw,
                    heightPct = params.height.toFloat() / sh
                )
            )
            Toast.makeText(this, "Scan area saved.", Toast.LENGTH_SHORT).show()
            removeRegionSelectorSafe()

            if (ScreenCaptureOcrService.hasProjectionSession) {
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
        scanningStatusView = null
        resultStatusView = null
        heroColourBox = null
        heroColourText = null
        followUpColourText = null
        errorTextView = null
        colourCardsContainer = null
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
