package com.yonopanel.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.util.Locale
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
    private val attachedPattern = Regex("""^(\d{1,4}[.,]\d{1,2})[xX×]$""")
    private val integerAttachedPattern = Regex("""^(\d{1,4})[xX×]$""")
    private val embeddedPattern = Regex("""(?<![\d.,])(\d{1,4}[.,]\d{1,2})[xX×](?![\d.,a-zA-Z])""")
    private val numberOnlyPattern = Regex("""^\d{1,4}[.,]\d{1,2}$|^\d{1,4}$""")
    private val suffixOnlyPattern = Regex("""^[xX×]$""")
    private val invalidFragmentChars = Regex("""[…?\-~_*]|\.{2,}""")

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

    fun analyzeBitmap(
        bitmap: Bitmap,
        source: String,
        callback: (OcrExtractionResult) -> Unit
    ) {
        if (bitmap.isRecycled || bitmap.width < 16 || bitmap.height < 16) {
            callback(OcrExtractionResult.Failure("Captured scan area is empty or too small.", source))
            return
        }

        // Upscale short horizontal history strips so ML Kit reads small pill digits cleanly
        val working = if (bitmap.height < 140) {
            val scale = (180f / bitmap.height.coerceAtLeast(1)).coerceIn(1.5f, 3.0f)
            val targetW = (bitmap.width * scale).toInt().coerceAtMost(2400)
            val targetH = (bitmap.height * scale).toInt().coerceAtMost(720)
            Bitmap.createScaledBitmap(bitmap, targetW, targetH, true)
        } else {
            bitmap
        }
        val ownsWorking = working !== bitmap

        fun cleanupAndEmit(result: OcrExtractionResult) {
            if (ownsWorking && !working.isRecycled) {
                working.recycle()
            }
            callback(result)
        }

        // First pass: direct bitmap
        val input = InputImage.fromBitmap(working, 0)
        recognizer.process(input)
            .addOnSuccessListener { visionText ->
                val direct = parseVisionText(visionText)
                if (direct.isNotEmpty()) {
                    cleanupAndEmit(OcrExtractionResult.Success(direct, visionText.text.trim(), source))
                    return@addOnSuccessListener
                }

                // Second pass: contrast-boosted grayscale copy for dark Aviator history pills
                val enhanced = createHighContrastCopy(working)
                val enhancedInput = InputImage.fromBitmap(enhanced, 0)
                recognizer.process(enhancedInput)
                    .addOnSuccessListener { enhancedText ->
                        enhanced.recycle()
                        val retry = parseVisionText(enhancedText)
                        if (retry.isNotEmpty()) {
                            cleanupAndEmit(
                                OcrExtractionResult.Success(
                                    retry,
                                    enhancedText.text.trim(),
                                    source
                                )
                            )
                        } else {
                            cleanupAndEmit(
                                OcrExtractionResult.NoMultipliersFound(
                                    rawText = enhancedText.text.trim().ifBlank { visionText.text.trim() },
                                    message = "No completed multipliers ending in 'x' detected in scan area.",
                                    source = source
                                )
                            )
                        }
                    }
                    .addOnFailureListener { ex ->
                        enhanced.recycle()
                        cleanupAndEmit(
                            OcrExtractionResult.Failure(
                                message = "On-device OCR failed: ${ex.localizedMessage ?: "unknown error"}",
                                source = source
                            )
                        )
                    }
            }
            .addOnFailureListener { ex ->
                cleanupAndEmit(
                    OcrExtractionResult.Failure(
                        message = "On-device OCR failed: ${ex.localizedMessage ?: "unknown error"}",
                        source = source
                    )
                )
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

    private fun parseCompletedMultiplier(token: String): Double? {
        if (token.isBlank() || invalidFragmentChars.containsMatchIn(token)) return null
        val normalized = token.replace(',', '.')
        // Reject leading/trailing dots like ".25" or "3."
        if (normalized.startsWith('.') || normalized.endsWith('.')) return null
        val value = normalized.toDoubleOrNull() ?: return null
        if (!value.isFinite() || value < 1.0 || value > 10000.0) return null
        return (value * 100.0).roundToLong() / 100.0
    }

    private fun parseVisionText(text: Text): List<ExtractedMultiplier> {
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

                    val attached = attachedPattern.find(raw)
                        ?: integerAttachedPattern.find(raw)
                    if (attached != null) {
                        val value = parseCompletedMultiplier(attached.groupValues[1])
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
                                    left = minOf(box?.left ?: 0, nextBox?.left ?: 0),
                                    top = minOf(box?.top ?: 0, nextBox?.top ?: 0),
                                    right = maxOf(box?.right ?: 0, nextBox?.right ?: 0),
                                    bottom = maxOf(box?.bottom ?: 0, nextBox?.bottom ?: 0)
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

        // Order top-to-bottom, left-to-right to mirror recent history strips
        return found.sortedWith(
            compareBy<ExtractedMultiplier>({ it.top / 36 }, { it.left })
        )
    }

    private fun createHighContrastCopy(src: Bitmap): Bitmap {
        val out = Bitmap.createBitmap(src.width, src.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val contrast = 1.75f
        val translate = (-0.5f * contrast + 0.5f) * 255f
        val matrix = ColorMatrix(
            floatArrayOf(
                contrast, 0f, 0f, 0f, translate,
                0f, contrast, 0f, 0f, translate,
                0f, 0f, contrast, 0f, translate,
                0f, 0f, 0f, 1f, 0f
            )
        )
        val gray = ColorMatrix().apply { setSaturation(0f) }
        gray.postConcat(matrix)
        paint.colorFilter = ColorMatrixColorFilter(gray)
        canvas.drawBitmap(src, 0f, 0f, paint)
        return out
    }
}
