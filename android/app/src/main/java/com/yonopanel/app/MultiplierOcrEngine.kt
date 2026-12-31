package com.yonopanel.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

enum class MultiplierTier(
    val label: String,
    val textColorHex: String,
    val bgColorHex: String,
    val borderColorHex: String
) {
    LIGHT_BLUE(
        label = "LIGHT BLUE",
        textColorHex = "#38BDF8",
        bgColorHex = "#0B2433",
        borderColorHex = "#38BDF8"
    ),
    PURPLE(
        label = "PURPLE",
        textColorHex = "#C084FC",
        bgColorHex = "#241138",
        borderColorHex = "#A855F7"
    ),
    PINK(
        label = "PINK",
        textColorHex = "#F472B6",
        bgColorHex = "#340F24",
        borderColorHex = "#EC4899"
    )
}

data class ExtractedMultiplier(
    val value: Double,
    val rawText: String,
    val left: Int,
    val top: Int,
    val right: Int,
    val bottom: Int
)

sealed class OcrExtractionResult {
    data class Success(
        val items: List<ExtractedMultiplier>,
        val rawText: String,
        val source: String
    ) : OcrExtractionResult()

    data class NoMultipliersFound(
        val rawText: String,
        val message: String,
        val source: String
    ) : OcrExtractionResult()

    data class Failure(
        val message: String,
        val source: String
    ) : OcrExtractionResult()
}

object MultiplierOcrEngine {

    // Strict completed-multiplier patterns (must end cleanly with x / X / ×)
    private val attachedPattern = Regex("""^([\dOoIl]{1,4}[.,][\dOoIl]{1,2})[xX×]$""")
    private val integerAttachedPattern = Regex("""^([\dOoIl]{1,4})[xX×]$""")
    private val embeddedPattern = Regex("""(?<![\d.,])([\dOoIl]{1,4}[.,][\dOoIl]{1,2})[xX×](?![\d.,a-zA-Z])""")
    private val numberOnlyPattern = Regex("""^[\dOoIl]{1,4}[.,][\dOoIl]{1,2}$|^[\dOoIl]{1,4}$""")
    private val suffixOnlyPattern = Regex("""^[xX×]$""")
    private val invalidFragmentChars = Regex("""[…?\-~_*+]|\.{2,}""")

    private val recognizer by lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }

    fun classifyTier(value: Double): MultiplierTier {
        return when {
            value >= 10.0 -> MultiplierTier.PINK
            value >= 2.0 -> MultiplierTier.PURPLE
            else -> MultiplierTier.LIGHT_BLUE
        }
    }

    /**
     * 3-pass OCR pipeline optimized for coloured multiplier pills on dark Aviator UIs:
     * 1. Upscaled RGB crop
     * 2. Chroma-max high-contrast grayscale (keeps cyan/purple/pink digits bright)
     * 3. Inverted binary threshold (crisp black text on white background)
     * Merges detections across passes with bounding-box NMS to prevent duplicates.
     */
    fun analyzeBitmap(
        bitmap: Bitmap,
        source: String,
        callback: (OcrExtractionResult) -> Unit
    ) {
        if (bitmap.isRecycled || bitmap.width < 16 || bitmap.height < 16) {
            callback(OcrExtractionResult.Failure("Captured scan area is empty or too small.", source))
            return
        }

        val working = upscaleForOcr(bitmap)
        val ownsWorking = working !== bitmap
        val imgW = working.width
        val collected = mutableListOf<ExtractedMultiplier>()
        val rawTexts = mutableListOf<String>()

        fun finish(errorMessage: String? = null) {
            if (ownsWorking && !working.isRecycled) {
                working.recycle()
            }
            val merged = mergeAndSortDetections(collected)
            val combinedRaw = rawTexts.filter { it.isNotBlank() }.distinct().joinToString("\n")
            when {
                merged.isNotEmpty() -> callback(
                    OcrExtractionResult.Success(merged, combinedRaw, source)
                )
                errorMessage != null -> callback(
                    OcrExtractionResult.Failure(errorMessage, source)
                )
                else -> callback(
                    OcrExtractionResult.NoMultipliersFound(
                        rawText = combinedRaw,
                        message = "No clearly visible completed multipliers in scan area.",
                        source = source
                    )
                )
            }
        }

        // Pass 1: direct upscaled RGB
        recognizer.process(InputImage.fromBitmap(working, 0))
            .addOnSuccessListener { text1 ->
                rawTexts.add(text1.text.trim())
                collected.addAll(parseVisionText(text1, imgW))

                // If Pass 1 already read 3+ clean pills on a narrow strip, skip extra passes for speed
                if (collected.size >= 3 && source == "media-projection-roi") {
                    finish()
                    return@addOnSuccessListener
                }

                // Pass 2: chroma-max inverted grayscale (preserves neon cyan/purple/pink)
                val chromaBmp = createChromaGrayCopy(working, binary = false)
                recognizer.process(InputImage.fromBitmap(chromaBmp, 0))
                    .addOnSuccessListener { text2 ->
                        chromaBmp.recycle()
                        rawTexts.add(text2.text.trim())
                        collected.addAll(parseVisionText(text2, imgW))

                        if (mergeAndSortDetections(collected).isNotEmpty()) {
                            finish()
                            return@addOnSuccessListener
                        }

                        // Pass 3: inverted high-contrast binary copy for faint/small dark-mode pills
                        val binaryBmp = createChromaGrayCopy(working, binary = true)
                        recognizer.process(InputImage.fromBitmap(binaryBmp, 0))
                            .addOnSuccessListener { text3 ->
                                binaryBmp.recycle()
                                rawTexts.add(text3.text.trim())
                                collected.addAll(parseVisionText(text3, imgW))
                                finish()
                            }
                            .addOnFailureListener { ex ->
                                binaryBmp.recycle()
                                finish("On-device OCR failed: ${ex.localizedMessage ?: "unknown error"}")
                            }
                    }
                    .addOnFailureListener { ex ->
                        chromaBmp.recycle()
                        finish("On-device OCR failed: ${ex.localizedMessage ?: "unknown error"}")
                    }
            }
            .addOnFailureListener { ex ->
                finish("On-device OCR failed: ${ex.localizedMessage ?: "unknown error"}")
            }
    }

    fun analyzeUri(
        context: Context,
        uri: Uri,
        source: String,
        callback: (OcrExtractionResult) -> Unit
    ) {
        val bitmap = try {
            context.contentResolver.openInputStream(uri)?.use { stream ->
                BitmapFactory.decodeStream(stream)
            }
        } catch (ex: Exception) {
            callback(
                OcrExtractionResult.Failure(
                    "Could not open selected screenshot: ${ex.localizedMessage ?: "I/O error"}",
                    source
                )
            )
            return
        }

        if (bitmap == null) {
            callback(OcrExtractionResult.Failure("Selected file could not be decoded as an image.", source))
            return
        }

        analyzeBitmap(bitmap, source) { result ->
            if (!bitmap.isRecycled) {
                bitmap.recycle()
            }
            callback(result)
        }
    }

    private fun upscaleForOcr(src: Bitmap): Bitmap {
        val minTargetHeight = 200f
        if (src.height >= minTargetHeight || src.width >= 2200) {
            return src
        }
        val scale = (minTargetHeight / src.height.coerceAtLeast(1)).coerceIn(1.5f, 3.2f)
        val targetW = (src.width * scale).toInt().coerceAtMost(2400)
        val targetH = (src.height * scale).toInt().coerceAtMost(800)
        return Bitmap.createScaledBitmap(src, targetW, targetH, true)
    }

    private fun normalizeNumericToken(token: String): String {
        val sb = StringBuilder(token.length)
        for (ch in token) {
            when (ch) {
                'O', 'o' -> sb.append('0')
                'I', 'l' -> sb.append('1')
                ',' -> sb.append('.')
                else -> sb.append(ch)
            }
        }
        return sb.toString()
    }

    private fun parseCompletedMultiplier(token: String): Double? {
        if (token.isBlank() || invalidFragmentChars.containsMatchIn(token)) return null
        val normalized = normalizeNumericToken(token)
        // Must contain only digits and at most one decimal point, not leading/trailing
        if (normalized.startsWith('.') || normalized.endsWith('.')) return null
        if (normalized.count { it == '.' } > 1) return null
        // Reject tokens that look like random letters converted entirely without any real digit
        if (!token.any { it.isDigit() }) return null
        val value = normalized.toDoubleOrNull() ?: return null
        if (!value.isFinite() || value < 1.0 || value > 10000.0) return null
        return (value * 100.0).roundToLong() / 100.0
    }

    private fun parseVisionText(text: Text, imgW: Int): List<ExtractedMultiplier> {
        val found = mutableListOf<ExtractedMultiplier>()
        for (block in text.textBlocks) {
            for (line in block.lines) {
                val elements = line.elements
                var i = 0
                while (i < elements.size) {
                    val el = elements[i]
                    val raw = el.text.trim()
                    val box = el.boundingBox

                    if (invalidFragmentChars.containsMatchIn(raw)) {
                        i++
                        continue
                    }

                    // Ignore partially cut-off edge glyphs touching ROI left/right border
                    val touchesEdge = box != null && (box.left <= 1 || box.right >= imgW - 1)

                    val attached = attachedPattern.find(raw)
                        ?: integerAttachedPattern.find(raw)
                    if (attached != null) {
                        val value = parseCompletedMultiplier(attached.groupValues[1])
                        if (value != null && !(touchesEdge && !raw.contains('.') && !raw.contains(','))) {
                            found.add(
                                ExtractedMultiplier(
                                    value = value,
                                    rawText = String.format(Locale.US, "%.2fx", value),
                                    left = box?.left ?: 0,
                                    top = box?.top ?: 0,
                                    right = box?.right ?: 0,
                                    bottom = box?.bottom ?: 0
                                )
                            )
                            i++
                            continue
                        }
                    }

                    val embedded = embeddedPattern.find(raw)
                    if (embedded != null) {
                        val value = parseCompletedMultiplier(embedded.groupValues[1])
                        if (value != null) {
                            found.add(
                                ExtractedMultiplier(
                                    value = value,
                                    rawText = String.format(Locale.US, "%.2fx", value),
                                    left = box?.left ?: 0,
                                    top = box?.top ?: 0,
                                    right = box?.right ?: 0,
                                    bottom = box?.bottom ?: 0
                                )
                            )
                            i++
                            continue
                        }
                    }

                    // Handle split OCR elements like "3.23" + "x"
                    if (i + 1 < elements.size &&
                        numberOnlyPattern.matches(raw) &&
                        suffixOnlyPattern.matches(elements[i + 1].text.trim())
                    ) {
                        val value = parseCompletedMultiplier(raw)
                        val nextBox = elements[i + 1].boundingBox
                        if (value != null) {
                            found.add(
                                ExtractedMultiplier(
                                    value = value,
                                    rawText = String.format(Locale.US, "%.2fx", value),
                                    left = min(box?.left ?: 0, nextBox?.left ?: 0),
                                    top = min(box?.top ?: 0, nextBox?.top ?: 0),
                                    right = max(box?.right ?: 0, nextBox?.right ?: 0),
                                    bottom = max(box?.bottom ?: 0, nextBox?.bottom ?: 0)
                                )
                            )
                            i += 2
                            continue
                        }
                    }

                    i++
                }
            }
        }
        return found
    }

    private fun boxIoU(a: ExtractedMultiplier, b: ExtractedMultiplier): Float {
        val left = max(a.left, b.left)
        val top = max(a.top, b.top)
        val right = min(a.right, b.right)
        val bottom = min(a.bottom, b.bottom)
        if (right <= left || bottom <= top) return 0f
        val inter = ((right - left) * (bottom - top)).toFloat()
        val areaA = ((a.right - a.left).coerceAtLeast(1) * (a.bottom - a.top).coerceAtLeast(1)).toFloat()
        val areaB = ((b.right - b.left).coerceAtLeast(1) * (b.bottom - b.top).coerceAtLeast(1)).toFloat()
        return inter / (areaA + areaB - inter).coerceAtLeast(1f)
    }

    private fun mergeAndSortDetections(raw: List<ExtractedMultiplier>): List<ExtractedMultiplier> {
        if (raw.isEmpty()) return emptyList()
        val kept = mutableListOf<ExtractedMultiplier>()
        for (item in raw) {
            val itemCenterX = (item.left + item.right) / 2
            val itemCenterY = (item.top + item.bottom) / 2
            val isDuplicate = kept.any { existing ->
                val exCenterX = (existing.left + existing.right) / 2
                val exCenterY = (existing.top + existing.bottom) / 2
                val sameRow = abs(exCenterY - itemCenterY) < 28
                val veryCloseX = abs(exCenterX - itemCenterX) < 24
                boxIoU(existing, item) > 0.30f || (sameRow && veryCloseX)
            }
            if (!isDuplicate) {
                kept.add(item)
            }
        }

        // Sort strictly by row band then horizontal center left-to-right
        return kept.sortedWith(
            compareBy<ExtractedMultiplier>(
                { ((it.top + it.bottom) / 2) / 40 },
                { (it.left + it.right) / 2 }
            )
        )
    }

    /**
     * Preserves bright coloured multiplier text (LIGHT BLUE, PURPLE, PINK) on dark backgrounds
     * by combining luminance with max RGB channel, then inverting to dark glyphs on white.
     */
    private fun createChromaGrayCopy(src: Bitmap, binary: Boolean): Bitmap {
        val w = src.width
        val h = src.height
        val pixels = IntArray(w * h)
        src.getPixels(pixels, 0, w, 0, 0, w, h)

        // Sample average luminance to check dark vs light theme
        var lumSum = 0L
        var count = 0
        val step = max(1, pixels.size / 12000)
        var idx = 0
        while (idx < pixels.size) {
            val c = pixels[idx]
            val r = (c shr 16) and 0xFF
            val g = (c shr 8) and 0xFF
            val b = c and 0xFF
            lumSum += (0.299 * r + 0.587 * g + 0.114 * b).toInt()
            count++
            idx += step
        }
        val isDarkBg = if (count > 0) (lumSum / count) < 132 else true

        val outPixels = IntArray(pixels.size)
        for (i in pixels.indices) {
            val c = pixels[i]
            val r = (c shr 16) and 0xFF
            val g = (c shr 8) and 0xFF
            val b = c and 0xFF
            val lum = 0.299f * r + 0.587f * g + 0.114f * b
            val chromaMax = max(r, max(g, b)).toFloat()
            val boosted = if (isDarkBg) lum * 0.35f + chromaMax * 0.65f else lum
            var v = if (isDarkBg) 255f - boosted else boosted
            if (binary) {
                v = if (v > 154f) 255f else 0f
            } else {
                // Crisp contrast stretch while retaining anti-aliased edges
                v = ((v - 128f) * 1.45f + 128f).coerceIn(0f, 255f)
            }
            val iv = v.toInt()
            outPixels[i] = Color.rgb(iv, iv, iv)
        }

        return Bitmap.createBitmap(outPixels, w, h, Bitmap.Config.ARGB_8888)
    }
}
