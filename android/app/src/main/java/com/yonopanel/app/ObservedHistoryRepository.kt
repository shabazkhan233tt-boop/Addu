package com.yonopanel.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class ObservedMultiplierRecord(
    val id: String,
    val value: Double,
    val rawText: String,
    val source: String,
    val timestampMs: Long
)

data class ObservedStatsSummary(
    val count: Int,
    val average: Double?,
    val highest: Double?,
    val lowest: Double?,
    val median: Double?,
    val latestValue: Double?,
    val latestSource: String?
)

class ObservedHistoryRepository(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun getAll(): List<ObservedMultiplierRecord> {
        val raw = prefs.getString(KEY_RECORDS, "[]") ?: "[]"
        val arr = try {
            JSONArray(raw)
        } catch (_: Exception) {
            return emptyList()
        }
        val list = mutableListOf<ObservedMultiplierRecord>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val value = obj.optDouble("value", Double.NaN)
            if (!value.isFinite() || value < 1.0 || value > 10000.0) continue
            list.add(
                ObservedMultiplierRecord(
                    id = obj.optString("id", UUID.randomUUID().toString()),
                    value = value,
                    rawText = obj.optString("rawText", ""),
                    source = obj.optString("source", "ocr"),
                    timestampMs = obj.optLong("timestampMs", 0L)
                )
            )
        }
        return list
    }

    @Synchronized
    fun addVerifiedBatch(items: List<ExtractedMultiplier>, source: String): Int {
        if (items.isEmpty()) return 0
        val current = getAll().toMutableList()
        val now = System.currentTimeMillis()
        for (item in items) {
            current.add(
                0,
                ObservedMultiplierRecord(
                    id = UUID.randomUUID().toString(),
                    value = item.value,
                    rawText = item.rawText,
                    source = source,
                    timestampMs = now
                )
            )
        }
        // Cap locally at 1000 verified observations to keep storage fast
        saveList(current.take(1000))
        return items.size
    }

    @Synchronized
    fun clearAll() {
        prefs.edit().putString(KEY_RECORDS, "[]").apply()
    }

    @Synchronized
    fun saveLastStatus(status: String, message: String, count: Int) {
        val obj = JSONObject().apply {
            put("status", status)
            put("message", message)
            put("count", count)
            put("timestampMs", System.currentTimeMillis())
        }
        prefs.edit().putString(KEY_LAST_STATUS, obj.toString()).apply()
    }

    @Synchronized
    fun getLastStatusJson(): String {
        return prefs.getString(
            KEY_LAST_STATUS,
            JSONObject().apply {
                put("status", "idle")
                put("message", "No OCR scan has been performed yet.")
                put("count", 0)
                put("timestampMs", 0L)
            }.toString()
        ) ?: "{}"
    }

    fun computeStats(): ObservedStatsSummary {
        val all = getAll()
        if (all.isEmpty()) {
            return ObservedStatsSummary(
                count = 0,
                average = null,
                highest = null,
                lowest = null,
                median = null,
                latestValue = null,
                latestSource = null
            )
        }
        val sorted = all.map { it.value }.sorted()
        val avg = sorted.average()
        val mid = sorted.size / 2
        val median = if (sorted.size % 2 == 0) {
            (sorted[mid - 1] + sorted[mid]) / 2.0
        } else {
            sorted[mid]
        }
        return ObservedStatsSummary(
            count = all.size,
            average = avg,
            highest = sorted.last(),
            lowest = sorted.first(),
            median = median,
            latestValue = all.first().value,
            latestSource = all.first().source
        )
    }

    fun toJsonArrayString(): String {
        val arr = JSONArray()
        for (rec in getAll()) {
            arr.put(
                JSONObject().apply {
                    put("id", rec.id)
                    put("value", rec.value)
                    put("rawText", rec.rawText)
                    put("source", rec.source)
                    put("observedAt", rec.timestampMs)
                }
            )
        }
        return arr.toString()
    }

    fun statsToJsonString(): String {
        val s = computeStats()
        return JSONObject().apply {
            put("count", s.count)
            put("average", s.average ?: JSONObject.NULL)
            put("highest", s.highest ?: JSONObject.NULL)
            put("lowest", s.lowest ?: JSONObject.NULL)
            put("median", s.median ?: JSONObject.NULL)
            put("latestValue", s.latestValue ?: JSONObject.NULL)
            put("latestSource", s.latestSource ?: JSONObject.NULL)
        }.toString()
    }

    private fun saveList(list: List<ObservedMultiplierRecord>) {
        val arr = JSONArray()
        for (rec in list) {
            arr.put(
                JSONObject().apply {
                    put("id", rec.id)
                    put("value", rec.value)
                    put("rawText", rec.rawText)
                    put("source", rec.source)
                    put("timestampMs", rec.timestampMs)
                }
            )
        }
        prefs.edit().putString(KEY_RECORDS, arr.toString()).apply()
    }

    companion object {
        private const val PREFS_NAME = "aviator_ai_lab_observed_ocr"
        private const val KEY_RECORDS = "verified_records_json"
        private const val KEY_LAST_STATUS = "last_scan_status_json"
    }
}
