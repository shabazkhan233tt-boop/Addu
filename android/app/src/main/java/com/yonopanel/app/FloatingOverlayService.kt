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
import android.graphics.PixelFormat
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.ImageButton
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import java.util.Locale
import kotlin.math.abs

class FloatingOverlayService : Service() {

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var valueTextView: TextView? = null
    private var statsTextView: TextView? = null
    private var statusTextView: TextView? = null
    private var isClosing = false
    private lateinit var repository: ObservedHistoryRepository

    companion object {
        const val CHANNEL_ID = "aviator_overlay_channel"
        const val NOTIFICATION_ID = 4201
        const val ACTION_START = "com.yonopanel.app.ACTION_START_OVERLAY"
        const val ACTION_STOP = "com.yonopanel.app.ACTION_STOP_OVERLAY"
        const val ACTION_REFRESH_FROM_REPO = "com.yonopanel.app.ACTION_REFRESH_OVERLAY_DATA"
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
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                closeOverlayAndStop()
                return START_NOT_STICKY
            }
            ACTION_REFRESH_FROM_REPO -> {
                bindObservedStats()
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
            bindObservedStats()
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

    private fun bindObservedStats() {
        val stats = repository.computeStats()
        val valView = valueTextView ?: return
        val statsView = statsTextView ?: return
        val statusView = statusTextView ?: return

        if (stats.count == 0 || stats.latestValue == null) {
            valView.text = "—"
            statsView.text = "Observed: 0 · Avg: — · High: —"
            val last = repository.getLastStatusJson()
            val lastStatus = try {
                org.json.JSONObject(last).optString("status")
            } catch (_: Exception) {
                ""
            }
            statusView.text = when (lastStatus) {
                "error" -> "Last scan failed · Check app"
                "empty" -> "No visible multipliers found"
                else -> "Awaiting verified OCR scan"
            }
            return
        }

        valView.text = String.format(Locale.US, "%.2fx", stats.latestValue)
        val avgTxt = stats.average?.let { String.format(Locale.US, "%.2fx", it) } ?: "—"
        val highTxt = stats.highest?.let { String.format(Locale.US, "%.2fx", it) } ?: "—"
        statsView.text = "Observed: ${stats.count} · Avg: $avgTxt · High: $highTxt"
        statusView.text = "Historical OCR only · Not a prediction"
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
            x = (metrics.widthPixels * 0.06f).toInt()
            y = (metrics.heightPixels * 0.16f).toInt()
        }

        valueTextView = view.findViewById(R.id.overlay_value)
        statsTextView = view.findViewById(R.id.overlay_stats)
        statusTextView = view.findViewById(R.id.overlay_status)
        bindObservedStats()

        view.findViewById<ImageButton>(R.id.overlay_close).setOnClickListener {
            closeOverlayAndStop()
        }

        // Launches MainActivity to request explicit MediaProjection consent for a real frame capture
        view.findViewById<TextView>(R.id.overlay_scan_btn).setOnClickListener {
            val scanIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(MainActivity.EXTRA_TRIGGER_SCAN, true)
            }
            startActivity(scanIntent)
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
        view.scaleX = 0.9f
        view.scaleY = 0.9f

        try {
            wm.addView(view, params)
            overlayView = view
            layoutParams = params
            view.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(220L)
                .setInterpolator(DecelerateInterpolator())
                .start()
        } catch (_: Exception) {
            Toast.makeText(this, "Could not display overlay window.", Toast.LENGTH_SHORT).show()
            broadcastState(false)
            stopSelf()
        }
    }

    private fun closeOverlayAndStop() {
        if (isClosing) return
        isClosing = true
        val view = overlayView
        if (view != null) {
            view.animate().cancel()
            view.animate()
                .alpha(0f)
                .scaleX(0.86f)
                .scaleY(0.86f)
                .setDuration(150L)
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
        val view = overlayView ?: return
        try {
            windowManager?.removeView(view)
        } catch (_: IllegalArgumentException) {
        }
        overlayView = null
        valueTextView = null
        statsTextView = null
        statusTextView = null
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
