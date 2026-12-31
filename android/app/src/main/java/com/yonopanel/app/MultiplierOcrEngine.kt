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

    private val attachedPattern = Regex("""^(\d{1,4}(?:[.,]\d{1,2})?)[xX×]$""")
    private val embeddedPattern = Regex("""(\d{1,4}[.,]\d{1,2})[xX×]""")
    private val numberOnlyPattern = Regex("""^\d{1,4}(?:[.,]\d{1,2})?$""")
    private val suffixOnlyPattern = Regex("""^[xX×]$""")

    private val recognizer by lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }

    fun analyzeBitmap(
        bitmap: Bitmap,
        source: String,
        callback: (OcrExtractionResult) -> Unit
    ) {
        if (bitmap.isRecycled || bitmap.width < 16 || bitmap.height < 16) {
            callback(OcrExtractionResult.Failure("Captured image is empty or invalid.", source))
            return
        }

        // First pass: original bitmap
        val input = InputImage.fromBitmap(bitmap, 0)
        recognizer.process(input)
            .addOnSuccessListener { visionText ->
                val direct = parseVisionText(visionText)
                if (direct.isNotEmpty()) {
                    callback(OcrExtractionResult.Success(direct, visionText.text.trim(), source))
                    return@addOnSuccessListener
                }

                // Second pass: contrast-boosted grayscale copy for dark UI screenshots
                val enhanced = createHighContrastCopy(bitmap)
                val enhancedInput = InputImage.fromBitmap(enhanced, 0)
                recognizer.process(enhancedInput)
                    .addOnSuccessListener { enhancedText ->
                        enhanced.recycle()
                        val retry = parseVisionText(enhancedText)
                        if (retry.isNotEmpty()) {
                            callback(
                                OcrExtractionResult.Success(
                                    retry,
                                    enhancedText.text.trim(),
                                    source
                                )
                            )
                        } else {
                            callback(
                                OcrExtractionResult.NoMultipliersFound(
                                    rawText = enhancedText.text.trim().ifBlank { visionText.text.trim() },
                                    message = "No visible multipliers ending in 'x' were detected. Never fabricating fake values.",
                                    source = source
                                )
                            )
                        }
                    }
                    .addOnFailureListener { ex ->
                        enhanced.recycle()
                        callback(
                            OcrExtractionResult.Failure(
                                message = "On-device OCR failed: ${ex.localizedMessage ?: "unknown error"}",
                                source = source
                            )
                        )
                    }
            }
            .addOnFailureListener { ex ->
                callback(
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

    private fun parseMultiplier(token: String): Double? {
        val normalized = token.replace(',', '.')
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

                    val attached = attachedPattern.find(raw)
                    if (attached != null) {
                        val value = parseMultiplier(attached.groupValues[1])
                        if (value != null) {
                            found.add(
                                ExtractedMultiplier(
                                    value = value,
                                    rawText = raw,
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
                        val value = parseMultiplier(embedded.groupValues[1])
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
                        val value = parseMultiplier(raw)
                        val nextBox = elements[i + 1].boundingBox
                        if (value != null) {
                            found.add(
                                ExtractedMultiplier(
                                    value = value,
                                    rawText = raw + elements[i + 1].text.trim(),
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

        // Order top-to-bottom, left-to-right to mirror history strips
        return found.sortedWith(
            compareBy<ExtractedMultiplier>({ it.top / 40 }, { it.left })
        )
    }

    private fun createHighContrastCopy(src: Bitmap): Bitmap {
        val out = Bitmap.createBitmap(src.width, src.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val contrast = 1.6f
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
