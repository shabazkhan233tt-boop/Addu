package com.yonopanel.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.UUID
import kotlin.math.abs

data class ObservedMultiplierRecord(
    val id: String,
    val value: Double,
    val rawText: String,
    val source: String,
    val timestampMs: Long,
    val tier: String = MultiplierOcrEngine.classifyTier(value).name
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

data class StripSyncResult(
    val addedCount: Int,
    val detectedCount: Int,
    val totalRead: Int,
    val latestCompleted: Double?
)

data class HistoricalFollowUpSummary(
    val baseTier: MultiplierTier?,
    val topFollowUpTier: MultiplierTier?,
    val matchCount: Int,
    val lightBlueCount: Int,
    val purpleCount: Int,
    val pinkCount: Int,
    val isTie: Boolean
)

class ObservedHistoryRepository(context: Context) {

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val regionStore = ScanRegionStore(appContext)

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
                    rawText = obj.optString("rawText", formatMultiplier(value)),
                    source = obj.optString("source", "ocr"),
                    timestampMs = obj.optLong("timestampMs", 0L),
                    tier = obj.optString("tier", MultiplierOcrEngine.classifyTier(value).name)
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
                    rawText = formatMultiplier(item.value),
                    source = source,
                    timestampMs = now,
                    tier = MultiplierOcrEngine.classifyTier(item.value).name
                )
            )
        }
        val capped = current.take(MAX_RECORDS)
        saveList(capped)
        saveLastStripSnapshot(items.map { it.value })
        val total = getTotalResultsRead() + items.size
        prefs.edit()
            .putInt(KEY_TOTAL_READ, total)
            .putInt(KEY_LAST_DETECTED_COUNT, items.size)
            .putString(KEY_LAST_ERROR, "")
            .putString(KEY_LAST_READ_STATUS, "RESULT READ")
            .apply()
        return items.size
    }

    /**
     * Hardened duplicate prevention for scrolling Aviator recent multiplier strips.
     * - Unchanged frames add 0 duplicates.
     * - Single-digit OCR jitter at the exact same slot (without shifting) is ignored.
     * - Shifted strips append ONLY newly completed leading rounds.
     */
    @Synchronized
    fun syncScannedStrip(items: List<ExtractedMultiplier>, source: String): StripSyncResult {
        if (items.isEmpty()) {
            prefs.edit().putInt(KEY_LAST_DETECTED_COUNT, 0).apply()
            return StripSyncResult(
                addedCount = 0,
                detectedCount = 0,
                totalRead = getTotalResultsRead(),
                latestCompleted = getAll().firstOrNull()?.value
            )
        }

        val currentValues = items.map { it.value }
        val prevValues = loadLastStripValues()

        // Guard against single-slot OCR jitter where tail positions match identically
        if (isSameLengthSingleSlotJitter(prevValues, currentValues)) {
            prefs.edit()
                .putInt(KEY_LAST_DETECTED_COUNT, items.size)
                .putString(KEY_LAST_ERROR, "")
                .putString(KEY_LAST_READ_STATUS, "RESULT READ")
                .apply()
            return StripSyncResult(
                addedCount = 0,
                detectedCount = items.size,
                totalRead = getTotalResultsRead(),
                latestCompleted = getAll().firstOrNull()?.value
            )
        }

        val newLeadingCount = computeNewLeadingCount(prevValues, currentValues)
        val newItems = if (newLeadingCount > 0) items.take(newLeadingCount) else emptyList()

        if (newItems.isNotEmpty()) {
            val stored = getAll().toMutableList()
            val now = System.currentTimeMillis()
            for (item in newItems.asReversed()) {
                stored.add(
                    0,
                    ObservedMultiplierRecord(
                        id = UUID.randomUUID().toString(),
                        value = item.value,
                        rawText = formatMultiplier(item.value),
                        source = source,
                        timestampMs = now,
                        tier = MultiplierOcrEngine.classifyTier(item.value).name
                    )
                )
            }
            saveList(stored.take(MAX_RECORDS))
        }

        saveLastStripSnapshot(currentValues)
        val updatedTotal = getTotalResultsRead() + newItems.size
        prefs.edit()
            .putInt(KEY_TOTAL_READ, updatedTotal)
            .putInt(KEY_LAST_DETECTED_COUNT, items.size)
            .putString(KEY_LAST_ERROR, "")
            .putString(KEY_LAST_READ_STATUS, "RESULT READ")
            .apply()

        val latest = getAll().firstOrNull()?.value ?: currentValues.firstOrNull()
        return StripSyncResult(
            addedCount = newItems.size,
            detectedCount = items.size,
            totalRead = updatedTotal,
            latestCompleted = latest
        )
    }

    private fun isSameLengthSingleSlotJitter(prev: List<Double>, current: List<Double>): Boolean {
        if (prev.size < 3 || current.size != prev.size) return false
        var mismatchCount = 0
        for (i in prev.indices) {
            if (!approxEqual(prev[i], current[i])) {
                mismatchCount++
            }
        }
        // Only treat as jitter if exactly 1 slot flickered AND it didn't shift horizontally
        return mismatchCount == 1 && !approxEqual(current[1], prev[0])
    }

    private fun computeNewLeadingCount(prev: List<Double>, current: List<Double>): Int {
        if (prev.isEmpty()) return current.size
        if (isSameSequence(prev, current)) return 0

        val maxOverlap = minOf(prev.size, current.size)
        for (overlap in maxOverlap downTo 1) {
            var matches = true
            for (i in 0 until overlap) {
                val curIdx = current.size - overlap + i
                if (!approxEqual(current[curIdx], prev[i])) {
                    matches = false
                    break
                }
            }
            if (matches) {
                return current.size - overlap
            }
        }

        if (current.size >= 2 && prev.size >= 2) {
            for (shift in 1 until current.size) {
                val compareLen = minOf(current.size - shift, prev.size)
                if (compareLen < 2) break
                var matches = true
                for (i in 0 until compareLen) {
                    if (!approxEqual(current[shift + i], prev[i])) {
                        matches = false
                        break
                    }
                }
                if (matches) {
                    return shift
                }
            }
        }

        return current.size
    }

    private fun isSameSequence(a: List<Double>, b: List<Double>): Boolean {
        if (a.size != b.size) return false
        for (i in a.indices) {
            if (!approxEqual(a[i], b[i])) return false
        }
        return true
    }

    private fun approxEqual(a: Double, b: Double): Boolean = abs(a - b) <= 0.01

    private fun saveLastStripSnapshot(values: List<Double>) {
        val arr = JSONArray()
        for (v in values.take(24)) {
            arr.put(v)
        }
        prefs.edit().putString(KEY_LAST_STRIP, arr.toString()).apply()
    }

    private fun loadLastStripValues(): List<Double> {
        val raw = prefs.getString(KEY_LAST_STRIP, "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            val list = mutableListOf<Double>()
            for (i in 0 until arr.length()) {
                val v = arr.optDouble(i, Double.NaN)
                if (v.isFinite() && v >= 1.0 && v <= 10000.0) {
                    list.add(v)
                }
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun getTotalResultsRead(): Int = prefs.getInt(KEY_TOTAL_READ, getAll().size)

    @Synchronized
    fun getLastDetectedCount(): Int = prefs.getInt(KEY_LAST_DETECTED_COUNT, 0)

    @Synchronized
    fun setLastError(error: String) {
        prefs.edit().putString(KEY_LAST_ERROR, error).apply()
    }

    @Synchronized
    fun getLastError(): String = prefs.getString(KEY_LAST_ERROR, "") ?: ""

    @Synchronized
    fun setLastReadStatus(status: String) {
        prefs.edit().putString(KEY_LAST_READ_STATUS, status).apply()
    }

    @Synchronized
    fun getLastReadStatus(): String = prefs.getString(KEY_LAST_READ_STATUS, "NO RESULT") ?: "NO RESULT"

    @Synchronized
    fun setLastDetectedCount(count: Int) {
        prefs.edit().putInt(KEY_LAST_DETECTED_COUNT, count.coerceAtLeast(0)).apply()
    }

    @Synchronized
    fun clearAll() {
        prefs.edit()
            .putString(KEY_RECORDS, "[]")
            .putString(KEY_LAST_STRIP, "[]")
            .putInt(KEY_TOTAL_READ, 0)
            .putInt(KEY_LAST_DETECTED_COUNT, 0)
            .putString(KEY_LAST_ERROR, "")
            .putString(KEY_LAST_READ_STATUS, "NO RESULT")
            .apply()
    }

    @Synchronized
    fun saveLastStatus(status: String, message: String, count: Int) {
        val obj = JSONObject().apply {
            put("status", status)
            put("message", message)
            put("count", count)
            put("timestampMs", System.currentTimeMillis())
        }
        val editor = prefs.edit().putString(KEY_LAST_STATUS, obj.toString())
        when (status) {
            "error", "denied", "empty" -> editor.putString(KEY_LAST_ERROR, message)
            "success" -> editor.putString(KEY_LAST_ERROR, "")
        }
        editor.apply()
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
            return ObservedStatsSummary(0, null, null, null, null, null, null)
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
            val tier = MultiplierOcrEngine.classifyTier(rec.value)
            arr.put(
                JSONObject().apply {
                    put("id", rec.id)
                    put("value", rec.value)
                    put("rawText", rec.rawText)
                    put("source", rec.source)
                    put("observedAt", rec.timestampMs)
                    put("tier", tier.name)
                    put("tierLabel", tier.label)
                    put("colorHex", tier.textColorHex)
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

    /**
     * Analyzes saved OCR history from oldest (bottom) to newest (top).
     * Counts which colour actually appeared immediately after each previous occurrence
     * of the latest observed colour. NEVER invents a result when data is missing or tied.
     */
    fun computeHistoricalFollowUp(records: List<ObservedMultiplierRecord> = getAll()): HistoricalFollowUpSummary {
        if (records.size < 2) {
            val base = records.firstOrNull()?.let { MultiplierOcrEngine.classifyTier(it.value) }
            return HistoricalFollowUpSummary(base, null, 0, 0, 0, 0, false)
        }
        val chronological = records.asReversed()
        val latestTier = MultiplierOcrEngine.classifyTier(chronological.last().value)

        var blue = 0
        var purple = 0
        var pink = 0

        for (i in 0 until chronological.size - 1) {
            val cur = MultiplierOcrEngine.classifyTier(chronological[i].value)
            if (cur == latestTier) {
                when (MultiplierOcrEngine.classifyTier(chronological[i + 1].value)) {
                    MultiplierTier.LIGHT_BLUE -> blue++
                    MultiplierTier.PURPLE -> purple++
                    MultiplierTier.PINK -> pink++
                }
            }
        }

        val total = blue + purple + pink
        if (total == 0) {
            return HistoricalFollowUpSummary(latestTier, null, 0, 0, 0, 0, false)
        }

        val counts = listOf(
            MultiplierTier.LIGHT_BLUE to blue,
            MultiplierTier.PURPLE to purple,
            MultiplierTier.PINK to pink
        )
        val maxVal = counts.maxOf { it.second }
        val leaders = counts.filter { it.second == maxVal }
        val isTie = leaders.size > 1
        val topTier = if (isTie) null else leaders.first().first

        return HistoricalFollowUpSummary(
            baseTier = latestTier,
            topFollowUpTier = topTier,
            matchCount = total,
            lightBlueCount = blue,
            purpleCount = purple,
            pinkCount = pink,
            isTie = isTie
        )
    }

    /**
     * Colour-analysis overlay snapshot: returns ONLY colour tier labels, NEVER numbers.
     */
    fun getDashboardSnapshotJson(scannerActive: Boolean): String {
        val all = getAll()
        val recentArr = JSONArray()
        for (rec in all.take(10)) {
            val tier = MultiplierOcrEngine.classifyTier(rec.value)
            recentArr.put(
                JSONObject().apply {
                    put("id", rec.id)
                    put("tier", tier.name)
                    put("colourName", tier.label)
                    put("textColorHex", tier.textColorHex)
                    put("bgColorHex", tier.bgColorHex)
                    put("borderColorHex", tier.borderColorHex)
                    put("observedAt", rec.timestampMs)
                }
            )
        }
        val latestTier = all.firstOrNull()?.let { MultiplierOcrEngine.classifyTier(it.value) }
        val followUp = computeHistoricalFollowUp(all)
        return JSONObject().apply {
            put("scannerActive", scannerActive)
            put("readStatus", getLastReadStatus())
            put("resultsDetected", getLastDetectedCount())
            put("totalResultsRead", getTotalResultsRead())
            put("ocrError", getLastError())
            put("lastColourName", latestTier?.label ?: JSONObject.NULL)
            put("lastColourTier", latestTier?.name ?: JSONObject.NULL)
            put("followUpColourName", followUp.topFollowUpTier?.label ?: JSONObject.NULL)
            put("followUpMatchCount", followUp.matchCount)
            put("followUpIsTie", followUp.isTie)
            put("followUpBlueCount", followUp.lightBlueCount)
            put("followUpPurpleCount", followUp.purpleCount)
            put("followUpPinkCount", followUp.pinkCount)
            put("recentColours", recentArr)
            put("region", regionStore.getRegion().toJsonObject())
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
                    put("tier", rec.tier)
                }
            )
        }
        prefs.edit().putString(KEY_RECORDS, arr.toString()).apply()
    }

    companion object {
        private const val PREFS_NAME = "aviator_ai_lab_observed_ocr"
        private const val KEY_RECORDS = "verified_records_json"
        private const val KEY_LAST_STATUS = "last_scan_status_json"
        private const val KEY_LAST_STRIP = "last_strip_values_json"
        private const val KEY_TOTAL_READ = "total_results_read_count"
        private const val KEY_LAST_DETECTED_COUNT = "last_detected_count"
        private const val KEY_LAST_ERROR = "last_ocr_error_text"
        private const val KEY_LAST_READ_STATUS = "last_read_status_label"
        private const val MAX_RECORDS = 1000

        fun formatMultiplier(value: Double): String = String.format(Locale.US, "%.2fx", value)
    }
}
