package com.yonopanel.app

import android.content.Context
import android.graphics.Point
import android.graphics.Rect
import android.os.Build
import android.util.DisplayMetrics
import android.view.WindowManager
import org.json.JSONObject

data class ScanRegion(
    val leftPct: Float = DEFAULT_LEFT_PCT,
    val topPct: Float = DEFAULT_TOP_PCT,
    val widthPct: Float = DEFAULT_WIDTH_PCT,
    val heightPct: Float = DEFAULT_HEIGHT_PCT
) {
    fun clamped(): ScanRegion {
        val w = widthPct.coerceIn(MIN_WIDTH_PCT, 1f)
        val h = heightPct.coerceIn(MIN_HEIGHT_PCT, 0.50f)
        val l = leftPct.coerceIn(0f, (1f - w).coerceAtLeast(0f))
        val t = topPct.coerceIn(0f, (1f - h).coerceAtLeast(0f))
        return ScanRegion(l, t, w, h)
    }

    fun toPixelRect(screenWidth: Int, screenHeight: Int): Rect {
        val safe = clamped()
        val sw = screenWidth.coerceAtLeast(1)
        val sh = screenHeight.coerceAtLeast(1)
        val left = (safe.leftPct * sw).toInt().coerceIn(0, (sw - 1).coerceAtLeast(0))
        val top = (safe.topPct * sh).toInt().coerceIn(0, (sh - 1).coerceAtLeast(0))
        val right = ((safe.leftPct + safe.widthPct) * sw).toInt().coerceIn(left + 1, sw)
        val bottom = ((safe.topPct + safe.heightPct) * sh).toInt().coerceIn(top + 1, sh)
        return Rect(left, top, right, bottom)
    }

    fun toJsonObject(): JSONObject = JSONObject().apply {
        val safe = clamped()
        put("leftPct", safe.leftPct.toDouble())
        put("topPct", safe.topPct.toDouble())
        put("widthPct", safe.widthPct.toDouble())
        put("heightPct", safe.heightPct.toDouble())
    }

    companion object {
        const val DEFAULT_LEFT_PCT = 0.03f
        const val DEFAULT_TOP_PCT = 0.14f
        const val DEFAULT_WIDTH_PCT = 0.94f
        const val DEFAULT_HEIGHT_PCT = 0.08f
        const val MIN_WIDTH_PCT = 0.16f
        const val MIN_HEIGHT_PCT = 0.04f

        /**
         * Returns the FULL physical display dimensions matching ImageReader's MediaProjection
         * buffer (including status bar, cutout, and navigation bar insets).
         */
        fun getRealScreenSize(context: Context): Point {
            val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bounds = wm.maximumWindowMetrics.bounds
                Point(bounds.width().coerceAtLeast(1), bounds.height().coerceAtLeast(1))
            } else {
                val metrics = DisplayMetrics()
                @Suppress("DEPRECATION")
                wm.defaultDisplay.getRealMetrics(metrics)
                Point(metrics.widthPixels.coerceAtLeast(1), metrics.heightPixels.coerceAtLeast(1))
            }
        }

        fun fromJson(raw: String?): ScanRegion? {
            if (raw.isNullOrBlank()) return null
            return try {
                val obj = JSONObject(raw)
                val l = obj.optDouble("leftPct", DEFAULT_LEFT_PCT.toDouble()).toFloat()
                val t = obj.optDouble("topPct", DEFAULT_TOP_PCT.toDouble()).toFloat()
                val w = obj.optDouble("widthPct", DEFAULT_WIDTH_PCT.toDouble()).toFloat()
                val h = obj.optDouble("heightPct", DEFAULT_HEIGHT_PCT.toDouble()).toFloat()
                if (!l.isFinite() || !t.isFinite() || !w.isFinite() || !h.isFinite()) {
                    null
                } else {
                    ScanRegion(l, t, w, h).clamped()
                }
            } catch (_: Exception) {
                null
            }
        }
    }
}

class ScanRegionStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun getRegion(): ScanRegion {
        val raw = prefs.getString(KEY_SCAN_REGION, null)
        return ScanRegion.fromJson(raw) ?: ScanRegion()
    }

    @Synchronized
    fun saveRegion(region: ScanRegion): ScanRegion {
        val safe = region.clamped()
        prefs.edit().putString(KEY_SCAN_REGION, safe.toJsonObject().toString()).apply()
        return safe
    }

    @Synchronized
    fun resetRegion(): ScanRegion {
        val def = ScanRegion()
        prefs.edit().putString(KEY_SCAN_REGION, def.toJsonObject().toString()).apply()
        return def
    }

    fun toJsonString(): String = getRegion().toJsonObject().toString()

    companion object {
        private const val PREFS_NAME = "aviator_ai_lab_observed_ocr"
        private const val KEY_SCAN_REGION = "scan_region_roi_json"
    }
}
