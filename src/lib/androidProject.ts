import JSZip from 'jszip';
import {
  ENHANCED_OFFLINE_HTML_SOURCE,
  ORIGINAL_HTML_SOURCE,
} from '../data/originalHtml';
import {
  RAW_colorsXml,
  RAW_floatingOverlayServiceKt,
  RAW_mainActivityKt,
  RAW_manifestXml,
  RAW_multiplierOcrEngineKt,
  RAW_observedHistoryRepoKt,
  RAW_overlayAreaVectorXml,
  RAW_overlayBtnSecondaryXml,
  RAW_overlayBtnStopXml,
  RAW_overlayFloatingLayoutXml,
  RAW_overlayRegionFrameXml,
  RAW_overlayRegionSelectorXml,
  RAW_overlayResizeHandleXml,
  RAW_scanRegionConfigKt,
  RAW_screenCapturePermissionActivityKt,
  RAW_screenCaptureServiceKt,
  RAW_stringsXml,
  RAW_themesXml,
} from '../data/androidScannerSources';

export interface AndroidProjectConfig {
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  doubleBackToExit: boolean;
  persistLocalStorage: boolean;
}

export interface AndroidProjectFile {
  path: string;
  content: string;
  language: 'java' | 'xml' | 'kotlin' | 'yaml' | 'html' | 'bash' | 'text';
  summary: string;
}

function sanitizePackageName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '');
  if (!cleaned.includes('.')) {
    return 'com.aviatorailab.app';
  }
  return cleaned;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildAndroidProjectFiles(
  config: AndroidProjectConfig
): AndroidProjectFile[] {
  const pkg = sanitizePackageName(config.packageName);
  const pkgPath = pkg.replace(/\./g, '/');
  const appNameSafe = config.appName.trim() || 'YONO PANEL';
  const versionNameSafe = config.versionName.trim() || '1.0.0';
  const versionCodeSafe = Math.max(1, Math.floor(config.versionCode || 1));
  const htmlAsset = config.persistLocalStorage
    ? ENHANCED_OFFLINE_HTML_SOURCE
    : ORIGINAL_HTML_SOURCE;

  const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "${appNameSafe.replace(/"/g, '')}"
include(":app")
`;

  const rootBuildGradle = `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`;

  const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`;

  const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.7-bin.zip
networkTimeout=10000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

  const appBuildGradle = `import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties()
if (keystorePropsFile.exists()) {
    keystorePropsFile.inputStream().use { keystoreProps.load(it) }
}

android {
    namespace = "${pkg}"
    compileSdk = 34

    defaultConfig {
        applicationId = "${pkg}"
        minSdk = 24
        targetSdk = 34
        versionCode = ${versionCodeSafe}
        versionName = "${versionNameSafe}"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        create("release") {
            val envStoreFile = System.getenv("KEYSTORE_FILE")
            val propStoreFile = keystoreProps.getProperty("storeFile")
            val resolvedFile = envStoreFile ?: propStoreFile
            if (!resolvedFile.isNullOrBlank()) {
                storeFile = rootProject.file(resolvedFile)
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                    ?: keystoreProps.getProperty("storePassword")
                keyAlias = System.getenv("KEY_ALIAS")
                    ?: keystoreProps.getProperty("keyAlias")
                keyPassword = System.getenv("KEY_PASSWORD")
                    ?: keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseSigning = signingConfigs.getByName("release")
            if (releaseSigning.storeFile != null && releaseSigning.storeFile!!.exists()) {
                signingConfig = releaseSigning
            }
        }
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.activity:activity-ktx:1.9.1")
    implementation("androidx.webkit:webkit:1.11.0")
    // Bundled on-device ML Kit Text Recognition (runs offline, no API key required)
    implementation("com.google.mlkit:text-recognition:16.0.1")
}
`;

  const proguardRules = `# Keep WebView JavaScript bridge intact
-keepattributes *Annotation*
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-dontwarn android.webkit.**

# Keep ML Kit text recognition & Play Services classes
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.** { *; }
-keep class com.google.android.odml.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**
-dontwarn com.google.android.odml.**
`;

  const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <!-- System-wide draggable floating overlay window -->
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />

    <!-- Foreground services required for Android 14+ overlay & MediaProjection -->
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

    <!-- No INTERNET permission: local-only on-device OCR & offline storage -->

    <application
        android:allowBackup="false"
        android:hardwareAccelerated="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:supportsRtl="true"
        android:theme="@style/Theme.AviatorAiLab.Splash">

        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|screenLayout|keyboardHidden"
            android:exported="true"
            android:launchMode="singleTop"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <!-- Native draggable system-wide floating overlay showing real OCR history stats -->
        <service
            android:name=".FloatingOverlayService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="User-initiated draggable floating overlay displaying verified historical OCR multiplier statistics." />
        </service>

        <!-- Explicit user-consented MediaProjection capture + on-device ML Kit OCR -->
        <service
            android:name=".ScreenCaptureOcrService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />
    </application>

</manifest>
`;

  const multiplierOcrEngineKt = `package ${pkg}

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

    private val attachedPattern = Regex("""^(\\d{1,4}(?:[.,]\\d{1,2})?)[xX×]$""")
    private val embeddedPattern = Regex("""(\\d{1,4}[.,]\\d{1,2})[xX×]""")
    private val numberOnlyPattern = Regex("""^\\d{1,4}(?:[.,]\\d{1,2})?$""")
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
                                message = "On-device OCR failed: \${ex.localizedMessage ?: "unknown error"}",
                                source = source
                            )
                        )
                    }
            }
            .addOnFailureListener { ex ->
                callback(
                    OcrExtractionResult.Failure(
                        message = "On-device OCR failed: \${ex.localizedMessage ?: "unknown error"}",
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
                    "Could not open selected screenshot: \${ex.localizedMessage ?: "I/O error"}",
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
`;

  const observedHistoryRepoKt = `package ${pkg}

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
`;

  const screenCaptureServiceKt = `package ${pkg}

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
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
    private var captureHandled = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var repository: ObservedHistoryRepository

    companion object {
        const val CHANNEL_ID = "aviator_capture_channel"
        const val NOTIFICATION_ID = 4202
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"
        const val ACTION_OCR_COMPLETED = "${pkg}.OCR_COMPLETED"
        const val EXTRA_OCR_STATUS = "extra_ocr_status"
        const val EXTRA_OCR_MESSAGE = "extra_ocr_message"
        const val EXTRA_OCR_COUNT = "extra_ocr_count"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        repository = ObservedHistoryRepository(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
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
            publishResult("error", "Screen capture permission was not granted.", 0)
            stopSelfSafely()
            return START_NOT_STICKY
        }

        captureSingleFrame(resultCode, data)
        return START_NOT_STICKY
    }

    private fun captureSingleFrame(resultCode: Int, data: Intent) {
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mgr == null) {
            publishResult("error", "MediaProjectionManager is unavailable on this device.", 0)
            stopSelfSafely()
            return
        }

        val projection = try {
            mgr.getMediaProjection(resultCode, data)
        } catch (ex: SecurityException) {
            publishResult("error", "Screen capture denied by Android security policy.", 0)
            stopSelfSafely()
            return
        }

        if (projection == null) {
            publishResult("error", "Could not acquire MediaProjection session.", 0)
            stopSelfSafely()
            return
        }

        mediaProjection = projection
        captureHandled = false

        val metrics = resources.displayMetrics
        val width = metrics.widthPixels.coerceAtLeast(1)
        val height = metrics.heightPixels.coerceAtLeast(1)
        val density = metrics.densityDpi

        val thread = HandlerThread("AviatorCaptureThread").apply { start() }
        handlerThread = thread
        val bgHandler = Handler(thread.looper)

        projection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                if (!captureHandled) {
                    publishResult("error", "Screen capture stopped before a frame was read.", 0)
                }
                releaseCaptureResources()
            }
        }, bgHandler)

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        imageReader = reader

        // Timeout guard so the service never hangs waiting for a blank frame
        bgHandler.postDelayed({
            if (!captureHandled) {
                captureHandled = true
                publishResult("error", "Timed out waiting for a visible screen frame.", 0)
                releaseCaptureResources()
                stopSelfSafely()
            }
        }, 5000L)

        reader.setOnImageAvailableListener({ ir ->
            if (captureHandled) return@setOnImageAvailableListener
            val image = try {
                ir.acquireLatestImage()
            } catch (_: Exception) {
                null
            } ?: return@setOnImageAvailableListener

            captureHandled = true
            val bitmap = try {
                val plane = image.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * width
                val padded = Bitmap.createBitmap(
                    width + rowPadding / pixelStride,
                    height,
                    Bitmap.Config.ARGB_8888
                )
                padded.copyPixelsFromBuffer(buffer)
                val cropped = Bitmap.createBitmap(padded, 0, 0, width, height)
                if (cropped !== padded) padded.recycle()
                cropped
            } catch (ex: Exception) {
                null
            } finally {
                image.close()
            }

            releaseCaptureResources()

            if (bitmap == null) {
                publishResult("error", "Failed to read pixel buffer from captured frame.", 0)
                stopSelfSafely()
                return@setOnImageAvailableListener
            }

            // Run real on-device ML Kit OCR — never fabricate fake results
            MultiplierOcrEngine.analyzeBitmap(bitmap, "media-projection") { result ->
                if (!bitmap.isRecycled) {
                    bitmap.recycle()
                }
                when (result) {
                    is OcrExtractionResult.Success -> {
                        val savedCount = repository.addVerifiedBatch(result.items, "media-projection")
                        publishResult(
                            "success",
                            "Extracted and saved \$savedCount verified multiplier\${if (savedCount == 1) "" else "s"} from screen frame.",
                            savedCount
                        )
                    }
                    is OcrExtractionResult.NoMultipliersFound -> {
                        publishResult("empty", result.message, 0)
                    }
                    is OcrExtractionResult.Failure -> {
                        publishResult("error", result.message, 0)
                    }
                }
                stopSelfSafely()
            }
        }, bgHandler)

        virtualDisplay = projection.createVirtualDisplay(
            "AviatorOcrCapture",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            bgHandler
        )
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

            // Push real updated stats to floating overlay if currently running
            if (FloatingOverlayService.isRunning) {
                val updateIntent = Intent(this, FloatingOverlayService::class.java).apply {
                    action = FloatingOverlayService.ACTION_REFRESH_FROM_REPO
                }
                startService(updateIntent)
            }
        }
    }

    private fun releaseCaptureResources() {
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

        handlerThread?.quitSafely()
        handlerThread = null
    }

    private fun startForegroundCompat() {
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentTitle(getString(R.string.capture_notif_title))
            .setContentText(getString(R.string.capture_notif_text))
            .setOngoing(true)
            .setSilent(true)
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
        releaseCaptureResources()
        super.onDestroy()
    }
}
`;

  const floatingOverlayServiceKt = `package ${pkg}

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
        const val ACTION_START = "${pkg}.ACTION_START_OVERLAY"
        const val ACTION_STOP = "${pkg}.ACTION_STOP_OVERLAY"
        const val ACTION_REFRESH_FROM_REPO = "${pkg}.ACTION_REFRESH_OVERLAY_DATA"
        const val ACTION_STATE_CHANGED = "${pkg}.OVERLAY_STATE_CHANGED"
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
        statsView.text = "Observed: \${stats.count} · Avg: \$avgTxt · High: \$highTxt"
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
`;

  const backPressedBody = config.doubleBackToExit
    ? `                val now = System.currentTimeMillis()
                if (now - lastBackPressMs < 2000L) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                } else {
                    lastBackPressMs = now
                    Toast.makeText(
                        this@MainActivity,
                        R.string.press_back_again,
                        Toast.LENGTH_SHORT
                    ).show()
                }`
    : `                isEnabled = false
                onBackPressedDispatcher.onBackPressed()`;

  const mainActivityKt = `package ${pkg}

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private var webView: WebView? = null
    private var lastBackPressMs: Long = 0L
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingOverlayStart = false
    private lateinit var repository: ObservedHistoryRepository

    private val galleryLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        val dataUri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        val uris = dataUri?.let { arrayOf(it) }
        callback.onReceiveValue(uris)
        filePathCallback = null
    }

    private val nativeGalleryOcrLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        if (uri == null) {
            notifyCaptureStatus("denied", "No screenshot selected.")
            return@registerForActivityResult
        }
        MultiplierOcrEngine.analyzeUri(this, uri, "gallery") { ocrResult ->
            when (ocrResult) {
                is OcrExtractionResult.Success -> {
                    val saved = repository.addVerifiedBatch(ocrResult.items, "gallery")
                    repository.saveLastStatus(
                        "success",
                        "Extracted \$saved verified multiplier\${if (saved == 1) "" else "s"} from gallery screenshot.",
                        saved
                    )
                    notifyCaptureStatus(
                        "success",
                        "Verified OCR complete: saved \$saved multiplier\${if (saved == 1) "" else "s"}."
                    )
                    refreshOverlayDataIfRunning()
                }
                is OcrExtractionResult.NoMultipliersFound -> {
                    repository.saveLastStatus("empty", ocrResult.message, 0)
                    notifyCaptureStatus("empty", ocrResult.message)
                }
                is OcrExtractionResult.Failure -> {
                    repository.saveLastStatus("error", ocrResult.message, 0)
                    notifyCaptureStatus("error", ocrResult.message)
                }
            }
            syncOverlayStateToJs()
        }
    }

    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val captureIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                putExtra(ScreenCaptureOcrService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureOcrService.EXTRA_RESULT_DATA, result.data)
            }
            ContextCompat.startForegroundService(this, captureIntent)
            notifyCaptureStatus("capturing", "Screen capture granted — reading visible frame with ML Kit OCR.")
        } else {
            val msg = "Screen capture permission denied. No values were captured or fabricated."
            repository.saveLastStatus("denied", msg, 0)
            notifyCaptureStatus("denied", msg)
        }
    }

    private val overlayPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        val granted = Settings.canDrawOverlays(this)
        if (granted && pendingOverlayStart) {
            launchOverlayService()
        } else if (!granted) {
            Toast.makeText(
                this,
                "Overlay permission denied. Enable 'Display over other apps' to launch the floating window.",
                Toast.LENGTH_SHORT
            ).show()
        }
        pendingOverlayStart = false
        syncOverlayStateToJs()
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        if (pendingOverlayStart && Settings.canDrawOverlays(this)) {
            launchOverlayService()
            pendingOverlayStart = false
        }
    }

    private val appEventsReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                FloatingOverlayService.ACTION_STATE_CHANGED -> syncOverlayStateToJs()
                ScreenCaptureOcrService.ACTION_OCR_COMPLETED -> {
                    val status = intent.getStringExtra(ScreenCaptureOcrService.EXTRA_OCR_STATUS) ?: "error"
                    val msg = intent.getStringExtra(ScreenCaptureOcrService.EXTRA_OCR_MESSAGE) ?: "OCR finished."
                    notifyCaptureStatus(status, msg)
                    syncOverlayStateToJs()
                }
            }
        }
    }

    private fun refreshOverlayDataIfRunning() {
        if (FloatingOverlayService.isRunning) {
            val intent = Intent(this, FloatingOverlayService::class.java).apply {
                action = FloatingOverlayService.ACTION_REFRESH_FROM_REPO
            }
            startService(intent)
        }
    }

    private fun launchOverlayService() {
        val intent = Intent(this, FloatingOverlayService::class.java).apply {
            action = FloatingOverlayService.ACTION_START
        }
        ContextCompat.startForegroundService(this, intent)
    }

    private fun requestAndStartOverlay() {
        if (!Settings.canDrawOverlays(this)) {
            pendingOverlayStart = true
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            )
            overlayPermissionLauncher.launch(intent)
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            pendingOverlayStart = true
            notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }

        launchOverlayService()
        syncOverlayStateToJs()
    }

    private fun requestRealScreenCapture() {
        try {
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
            if (mgr != null) {
                screenCaptureLauncher.launch(mgr.createScreenCaptureIntent())
            } else {
                notifyCaptureStatus("error", "MediaProjectionManager is unavailable on this device.")
            }
        } catch (ex: Exception) {
            notifyCaptureStatus("error", "Failed to start MediaProjection prompt: \${ex.localizedMessage ?: "unknown error"}")
        }
    }

    private fun syncOverlayStateToJs() {
        val wv = webView ?: return
        val granted = Settings.canDrawOverlays(this)
        val running = FloatingOverlayService.isRunning
        val latest = repository.computeStats().latestValue?.let {
            String.format(java.util.Locale.US, "%.2fx", it)
        } ?: ""
        wv.post {
            wv.evaluateJavascript(
                "window.__onAndroidOverlayState && window.__onAndroidOverlayState($granted, $running, '$latest');",
                null
            )
        }
    }

    private fun notifyCaptureStatus(status: String, message: String) {
        val wv = webView ?: return
        val safeStatus = JSONObject.quote(status)
        val safeMsg = JSONObject.quote(message)
        wv.post {
            wv.evaluateJavascript(
                "window.__onAndroidScreenCaptureStatus && window.__onAndroidScreenCaptureStatus($safeStatus, $safeMsg);",
                null
            )
        }
    }

    inner class AviatorBridge {
        @JavascriptInterface
        fun requestScreenCapture() {
            runOnUiThread { requestRealScreenCapture() }
        }

        @JavascriptInterface
        fun scanGalleryScreenshot() {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "image/*"
                }
                nativeGalleryOcrLauncher.launch(Intent.createChooser(intent, "Select screenshot for OCR"))
            }
        }

        @JavascriptInterface
        fun startOverlay() {
            runOnUiThread { requestAndStartOverlay() }
        }

        @JavascriptInterface
        fun reopenOverlay() {
            runOnUiThread { requestAndStartOverlay() }
        }

        @JavascriptInterface
        fun stopOverlay() {
            runOnUiThread {
                val intent = Intent(this@MainActivity, FloatingOverlayService::class.java).apply {
                    action = FloatingOverlayService.ACTION_STOP
                }
                startService(intent)
                syncOverlayStateToJs()
            }
        }

        @JavascriptInterface
        fun hasOverlayPermission(): Boolean = Settings.canDrawOverlays(this@MainActivity)

        @JavascriptInterface
        fun isOverlayRunning(): Boolean = FloatingOverlayService.isRunning

        @JavascriptInterface
        fun getObservedHistoryJson(): String = repository.toJsonArrayString()

        @JavascriptInterface
        fun getObservedStatsJson(): String = repository.statsToJsonString()

        @JavascriptInterface
        fun getLastScanStatusJson(): String = repository.getLastStatusJson()

        @JavascriptInterface
        fun clearObservedHistory() {
            repository.clearAll()
            refreshOverlayDataIfRunning()
            syncOverlayStateToJs()
        }

        @JavascriptInterface
        fun saveVerifiedMultipliersJson(jsonArrayStr: String?): Int {
            if (jsonArrayStr.isNullOrBlank()) return 0
            return try {
                val arr = JSONArray(jsonArrayStr)
                val items = mutableListOf<ExtractedMultiplier>()
                for (i in 0 until arr.length()) {
                    val v = arr.optDouble(i, Double.NaN)
                    if (v.isFinite() && v in 1.0..10000.0) {
                        items.add(
                            ExtractedMultiplier(
                                value = v,
                                rawText = String.format(java.util.Locale.US, "%.2fx", v),
                                left = 0, top = 0, right = 0, bottom = 0
                            )
                        )
                    }
                }
                val count = repository.addVerifiedBatch(items, "verified-webview-ocr")
                refreshOverlayDataIfRunning()
                syncOverlayStateToJs()
                count
            } catch (_: Exception) {
                0
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)

        repository = ObservedHistoryRepository(this)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.parseColor("#07080B")
        window.navigationBarColor = Color.parseColor("#07080B")

        val insetsController = WindowCompat.getInsetsController(window, window.decorView)
        insetsController.isAppearanceLightStatusBars = false
        insetsController.isAppearanceLightNavigationBars = false

        setContentView(R.layout.activity_main)

        val root = findViewById<View>(R.id.root_container)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, windowInsets ->
            val bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        val wv = findViewById<WebView>(R.id.webview)
        webView = wv
        wv.setBackgroundColor(Color.parseColor("#07080B"))
        wv.overScrollMode = View.OVER_SCROLL_NEVER
        wv.isVerticalScrollBarEnabled = false
        wv.isHorizontalScrollBarEnabled = false

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            cacheMode = WebSettings.LOAD_NO_CACHE
            allowFileAccess = true
            allowContentAccess = true
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        wv.addJavascriptInterface(AviatorBridge(), "AviatorAndroidBridge")

        wv.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "image/*"
                    }
                    galleryLauncher.launch(Intent.createChooser(intent, "Select screenshot"))
                    true
                } catch (_: Exception) {
                    filePathCallback = null
                    false
                }
            }
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                return !url.startsWith("https://appassets.androidplatform.net/") &&
                    !url.startsWith("file:///android_asset/")
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                syncOverlayStateToJs()
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val activeWebView = webView
                if (activeWebView != null && activeWebView.canGoBack()) {
                    activeWebView.goBack()
                    return
                }
${backPressedBody}
            }
        })

        val filter = IntentFilter().apply {
            addAction(FloatingOverlayService.ACTION_STATE_CHANGED)
            addAction(ScreenCaptureOcrService.ACTION_OCR_COMPLETED)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(appEventsReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(appEventsReceiver, filter)
        }

        if (savedInstanceState != null) {
            wv.restoreState(savedInstanceState)
        } else {
            wv.loadUrl(LOCAL_ASSET_URL)
        }

        if (intent?.getBooleanExtra(EXTRA_TRIGGER_SCAN, false) == true) {
            requestRealScreenCapture()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.getBooleanExtra(EXTRA_TRIGGER_SCAN, false)) {
            requestRealScreenCapture()
        }
    }

    override fun onResume() {
        super.onResume()
        syncOverlayStateToJs()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView?.saveState(outState)
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(appEventsReceiver)
        } catch (_: IllegalArgumentException) {
        }
        webView?.apply {
            stopLoading()
            destroy()
        }
        webView = null
        // Intentionally leave FloatingOverlayService alive while switching apps.
        super.onDestroy()
    }

    companion object {
        private const val LOCAL_ASSET_URL = "https://appassets.androidplatform.net/assets/index.html"
        const val EXTRA_TRIGGER_SCAN = "extra_trigger_scan"
    }
}
`;

  const overlayBgCardXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
    <gradient
        android:angle="135"
        android:startColor="#170A0E"
        android:centerColor="#0B0709"
        android:endColor="#12080C" />
    <corners android:radius="18dp" />
    <stroke
        android:width="1.5dp"
        android:color="#FF2244" />
</shape>
`;

  const overlayBtnScanXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
    <solid android:color="#E11D38" />
    <corners android:radius="10dp" />
</shape>
`;

  const overlayBtnCloseXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="oval">
    <solid android:color="#241016" />
    <stroke
        android:width="1dp"
        android:color="#52202A" />
</shape>
`;

  const overlayCloseVectorXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="16dp"
    android:height="16dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#00000000"
        android:pathData="M18,6 L6,18 M6,6 L18,18"
        android:strokeWidth="2.4"
        android:strokeColor="#F4F5F7"
        android:strokeLineCap="round" />
</vector>
`;

  const overlayFloatingLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/overlay_drag_root"
    android:layout_width="228dp"
    android:layout_height="wrap_content"
    android:background="@drawable/overlay_bg_card"
    android:elevation="12dp"
    android:orientation="vertical"
    android:padding="14dp">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:gravity="center_vertical"
        android:orientation="horizontal">

        <TextView
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:fontFamily="sans-serif-medium"
            android:letterSpacing="0.08"
            android:text="${escapeXml(appNameSafe)}"
            android:textColor="#FF4B60"
            android:textSize="11sp"
            android:textStyle="bold" />

        <ImageButton
            android:id="@+id/overlay_close"
            android:layout_width="28dp"
            android:layout_height="28dp"
            android:background="@drawable/overlay_btn_close"
            android:contentDescription="@string/overlay_action_close"
            android:padding="6dp"
            android:src="@drawable/ic_overlay_close" />
    </LinearLayout>

    <TextView
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="10dp"
        android:letterSpacing="0.06"
        android:text="@string/overlay_latest_label"
        android:textColor="#B8A3AA"
        android:textSize="10sp" />

    <TextView
        android:id="@+id/overlay_value"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="2dp"
        android:fontFamily="monospace"
        android:text="—"
        android:textColor="#FF2244"
        android:textSize="32sp"
        android:textStyle="bold" />

    <TextView
        android:id="@+id/overlay_stats"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="2dp"
        android:fontFamily="monospace"
        android:text="Observed: 0 · Avg: — · High: —"
        android:textColor="#D4C2C8"
        android:textSize="10sp" />

    <TextView
        android:id="@+id/overlay_status"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="3dp"
        android:text="@string/overlay_awaiting_scan"
        android:textColor="#9A888F"
        android:textSize="10sp" />

    <TextView
        android:id="@+id/overlay_scan_btn"
        android:layout_width="match_parent"
        android:layout_height="34dp"
        android:layout_marginTop="10dp"
        android:background="@drawable/overlay_btn_scan"
        android:gravity="center"
        android:text="@string/overlay_action_scan"
        android:textColor="#FFFFFF"
        android:textSize="12sp"
        android:textStyle="bold" />

</LinearLayout>
`;

  const activityMainXml = `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/root_container"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@color/brand_obsidian">

    <WebView
        android:id="@+id/webview"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:background="@color/brand_obsidian" />

</FrameLayout>
`;

  const colorsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="brand_obsidian">#07080B</color>
    <color name="brand_surface">#100B0E</color>
    <color name="brand_crimson">#E11D38</color>
    <color name="brand_crimson_bright">#FF2244</color>
    <color name="ic_launcher_background">#090A0E</color>
</resources>
`;

  const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escapeXml(appNameSafe)}</string>
    <string name="press_back_again">Press back again to exit</string>
    <string name="overlay_channel_name">Floating Overlay</string>
    <string name="overlay_channel_desc">Keeps the draggable historical multiplier overlay active over other apps.</string>
    <string name="overlay_notif_title">${escapeXml(appNameSafe)} Overlay Active</string>
    <string name="overlay_notif_text">Showing verified OCR history · Tap X to stop.</string>
    <string name="overlay_action_close">Close overlay</string>
    <string name="overlay_latest_label">LATEST VERIFIED OCR</string>
    <string name="overlay_awaiting_scan">Awaiting verified OCR scan</string>
    <string name="overlay_action_scan">Scan Screen (OCR)</string>
    <string name="capture_channel_name">Screen Capture OCR</string>
    <string name="capture_notif_title">Reading visible screen frame</string>
    <string name="capture_notif_text">On-device ML Kit OCR in progress.</string>
</resources>
`;

  const themesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.AviatorAiLab" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="android:windowBackground">@color/brand_obsidian</item>
        <item name="android:statusBarColor">@color/brand_obsidian</item>
        <item name="android:navigationBarColor">@color/brand_obsidian</item>
        <item name="colorPrimary">@color/brand_crimson</item>
        <item name="colorAccent">@color/brand_crimson_bright</item>
    </style>

    <style name="Theme.AviatorAiLab.Splash" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">@color/brand_obsidian</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_round</item>
        <item name="windowSplashScreenIconBackgroundColor">@color/brand_obsidian</item>
        <item name="postSplashScreenTheme">@style/Theme.AviatorAiLab</item>
    </style>
</resources>
`;

  const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`;

  const keystoreExample = `# Copy this file to keystore.properties and fill in your real release key details.
# Never commit keystore.properties or your .jks file to public Git repositories.
storeFile=release.jks
storePassword=CHANGE_ME_STRONG_PASSWORD
keyAlias=aviator-lab-release
keyPassword=CHANGE_ME_STRONG_PASSWORD
`;

  const generateKeystoreSh = `#!/usr/bin/env bash
set -euo pipefail

KEYSTORE_PATH="\${1:-release.jks}"
KEY_ALIAS="\${2:-aviator-lab-release}"

if [[ -f "$KEYSTORE_PATH" ]]; then
  echo "Keystore already exists at $KEYSTORE_PATH"
  exit 1
fi

read -rsp "Enter keystore & key password (min 6 chars): " PASS
echo
read -rsp "Confirm password: " PASS2
echo

if [[ "$PASS" != "$PASS2" || \${#PASS} -lt 6 ]]; then
  echo "Passwords did not match or were shorter than 6 characters."
  exit 1
fi

keytool -genkeypair -v \\
  -keystore "$KEYSTORE_PATH" \\
  -alias "$KEY_ALIAS" \\
  -keyalg RSA \\
  -keysize 2048 \\
  -validity 10000 \\
  -storepass "$PASS" \\
  -keypass "$PASS" \\
  -dname "CN=${appNameSafe}, OU=Education, O=${appNameSafe}, L=Local, S=Local, C=US"

cat > keystore.properties <<EOF
storeFile=$KEYSTORE_PATH
storePassword=$PASS
keyAlias=$KEY_ALIAS
keyPassword=$PASS
EOF

echo "Created $KEYSTORE_PATH and keystore.properties"
`;

  const buildReleaseSh = `#!/usr/bin/env bash
set -euo pipefail

if [[ ! -f keystore.properties && -z "\${KEYSTORE_FILE:-}" ]]; then
  echo "Missing keystore.properties. Run ./scripts/generate-keystore.sh first."
  exit 1
fi

if [[ -x ./gradlew ]]; then
  ./gradlew --no-daemon clean assembleRelease
else
  gradle --no-daemon clean assembleRelease
fi

APK_PATH="app/build/outputs/apk/release/app-release.apk"
if [[ -f "$APK_PATH" ]]; then
  echo "Signed release APK built at: $APK_PATH"
  ls -lh "$APK_PATH"
else
  echo "APK not found at expected path: $APK_PATH"
  exit 1
fi
`;

  const githubWorkflow = `name: Build Signed Release APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build-apk:
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

      - name: Set up Android SDK
        uses: android-actions/setup-android@v3
        with:
          packages: "platform-tools platforms;android-34 build-tools;34.0.0"

      - name: Set up Gradle 8.7
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: "8.7"

      - name: Configure release signing keystore
        shell: bash
        env:
          KEYSTORE_BASE64: \${{ secrets.ANDROID_KEYSTORE_BASE64 }}
          KEYSTORE_PASSWORD: \${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          KEY_ALIAS: \${{ secrets.ANDROID_KEY_ALIAS }}
          KEY_PASSWORD: \${{ secrets.ANDROID_KEY_PASSWORD }}
        run: |
          rm -f release.jks
          if [[ -n "$KEYSTORE_BASE64" && -n "$KEYSTORE_PASSWORD" && -n "$KEY_ALIAS" && -n "$KEY_PASSWORD" ]]; then
            echo "$KEYSTORE_BASE64" | base64 -d > release.jks
            echo "KEYSTORE_FILE=release.jks" >> "$GITHUB_ENV"
            echo "KEYSTORE_PASSWORD=$KEYSTORE_PASSWORD" >> "$GITHUB_ENV"
            echo "KEY_ALIAS=$KEY_ALIAS" >> "$GITHUB_ENV"
            echo "KEY_PASSWORD=$KEY_PASSWORD" >> "$GITHUB_ENV"
          else
            EPHEMERAL_PASS="$(openssl rand -hex 16)"
            keytool -genkeypair -v \\
              -keystore release.jks \\
              -alias yono-panel-release \\
              -keyalg RSA -keysize 2048 -validity 10000 \\
              -storepass "$EPHEMERAL_PASS" -keypass "$EPHEMERAL_PASS" \\
              -dname "CN=${appNameSafe}, OU=App, O=${appNameSafe}, C=US"
            echo "KEYSTORE_FILE=release.jks" >> "$GITHUB_ENV"
            echo "KEYSTORE_PASSWORD=$EPHEMERAL_PASS" >> "$GITHUB_ENV"
            echo "KEY_ALIAS=yono-panel-release" >> "$GITHUB_ENV"
            echo "KEY_PASSWORD=$EPHEMERAL_PASS" >> "$GITHUB_ENV"
          fi

      - name: Build signed release APK
        run: gradle --no-daemon clean assembleRelease

      - name: Rename and verify APK
        run: |
          mkdir -p artifacts
          cp app/build/outputs/apk/release/app-release.apk artifacts/yono-panel-v${versionNameSafe}-release.apk
          ls -lh artifacts/

      - name: Upload signed APK build artifact
        uses: actions/upload-artifact@v4
        with:
          name: YONO-PANEL-signed-release-apk
          path: artifacts/yono-panel-v${versionNameSafe}-release.apk
          retention-days: 30
`;

  const gitignore = `*.iml
.gradle/
.idea/
build/
app/build/
keystore.properties
*.jks
*.keystore
local.properties
`;

  const readme = `# ${appNameSafe} — Production-Oriented Android Kotlin Project

Native Kotlin Android application combining:
- **System-Wide Draggable Floating Overlay** (\`FloatingOverlayService.kt\`, \`SYSTEM_ALERT_WINDOW\`, Android 14+ \`specialUse\` foreground service)
- **Real MediaProjection Screen Capture** (\`ScreenCaptureOcrService.kt\`, explicit user consent, \`VirtualDisplay\` + \`ImageReader\`, Android 14+ \`mediaProjection\` foreground service + \`MediaProjection.Callback\`)
- **On-Device ML Kit OCR** (\`MultiplierOcrEngine.kt\`, bundled \`com.google.mlkit:text-recognition:16.0.1\`, zero API keys, strict \`x\`-suffix parsing, explicit extraction errors—never fabricates fake numbers)
- **Persistent Local Repository** (\`ObservedHistoryRepository.kt\`, stores verified OCR results & computes real average, highest, lowest, and median)

## Important Disclaimer
- This app **only reads visible multipliers** from user-consented screen captures or gallery screenshots.
- It **never** fabricates random numbers as actual game results and **never** claims to predict future crash multipliers.
- HTML/WebView alone cannot render system-wide overlays or capture other apps' screens; those features run natively in Kotlin.

## Build Instructions

### Option 1: GitHub Actions Cloud Signed Release APK (No local Android Studio required)
1. Unzip this project and push it to a GitHub repository.
2. (Recommended for permanent update signing) Add secrets:
   - \`ANDROID_KEYSTORE_BASE64\`
   - \`ANDROID_KEYSTORE_PASSWORD\`
   - \`ANDROID_KEY_ALIAS\`
   - \`ANDROID_KEY_PASSWORD\`
3. Open **Actions** -> **Build Signed Release APK** -> Run workflow.
4. Download artifact **AVIATOR-AI-LAB-signed-release-apk** and install on Android.

### Option 2: Local Android Studio / CLI Build
1. Install JDK 17 and Android SDK (API 34).
2. Generate a keystore and build:
   \`\`\`bash
   chmod +x scripts/generate-keystore.sh scripts/build-release-apk.sh
   ./scripts/generate-keystore.sh
   ./scripts/build-release-apk.sh
   \`\`\`
3. Output signed APK: \`app/build/outputs/apk/release/app-release.apk\`.

## Android Runtime Permissions
- **Display over other apps** (\`SYSTEM_ALERT_WINDOW\`) — prompted explicitly when launching the floating overlay.
- **Screen capture** (\`MediaProjection\`) — Android shows the system consent prompt before every capture frame.
- **Notifications** (\`POST_NOTIFICATIONS\`, Android 13+) — displays active foreground service status and Close action.
- **No \`INTERNET\` permission** — all OCR and local statistics stay strictly on-device.
`;

  const withPkg = (src: string) => src.replaceAll('com.yonopanel.app', pkg);
  const withAppName = (src: string) =>
    src.replaceAll('YONO PANEL', escapeXml(appNameSafe));

  return [
    {
      path: `app/src/main/java/${pkgPath}/ScanRegionConfig.kt`,
      content: withPkg(RAW_scanRegionConfigKt),
      language: 'kotlin',
      summary:
        'Full physical display bounds ROI model & SharedPreferences store matching MediaProjection 1:1.',
    },
    {
      path: `app/src/main/java/${pkgPath}/ScreenCapturePermissionActivity.kt`,
      content: withPkg(RAW_screenCapturePermissionActivityKt),
      language: 'kotlin',
      summary:
        'Transparent zero-UI Activity for first-run MediaProjection consent so tapping START on the overlay never opens MainActivity.',
    },
    {
      path: `app/src/main/java/${pkgPath}/ScreenCaptureOcrService.kt`,
      content: withPkg(RAW_screenCaptureServiceKt),
      language: 'kotlin',
      summary:
        'Continuous MediaProjection + VirtualDisplay ROI scanner cropping only the history area with START/STOP controls and real error reporting.',
    },
    {
      path: `app/src/main/java/${pkgPath}/MultiplierOcrEngine.kt`,
      content: withPkg(RAW_multiplierOcrEngineKt),
      language: 'kotlin',
      summary:
        'On-device ML Kit OCR engine with ROI upscaling, dark-UI contrast retry, strict completed x-suffix parsing, and Light Blue/Purple/Pink tier classification.',
    },
    {
      path: `app/src/main/java/${pkgPath}/ObservedHistoryRepository.kt`,
      content: withPkg(RAW_observedHistoryRepoKt),
      language: 'kotlin',
      summary:
        'Persistent SharedPreferences store with suffix/prefix strip deduplication, total results read, OCR error tracking, and coloured card snapshots.',
    },
    {
      path: `app/src/main/java/${pkgPath}/FloatingOverlayService.kt`,
      content: withPkg(RAW_floatingOverlayServiceKt),
      language: 'kotlin',
      summary:
        'Native WindowManager floating overlay with coloured cards, 5 live readouts, START/STOP SCANNING, and draggable/resizable ROI selector.',
    },
    {
      path: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      content: withPkg(RAW_mainActivityKt),
      language: 'kotlin',
      summary:
        'Kotlin host coordinating SYSTEM_ALERT_WINDOW, MediaProjection consent, WebViewAssetLoader, ROI region bridge, and live scanner broadcasts.',
    },
    {
      path: 'app/src/main/AndroidManifest.xml',
      content: RAW_manifestXml,
      language: 'xml',
      summary:
        'Declares SYSTEM_ALERT_WINDOW, specialUse overlay FGS, mediaProjection capture FGS, and zero INTERNET permission.',
    },
    {
      path: 'app/build.gradle.kts',
      content: appBuildGradle,
      language: 'kotlin',
      summary:
        'Kotlin Android Gradle config with bundled ML Kit Text Recognition 16.0.1 and release signingConfig.',
    },
    {
      path: 'app/src/main/res/layout/overlay_floating_card.xml',
      content: RAW_overlayFloatingLayoutXml,
      language: 'xml',
      summary:
        'Floating overlay layout with SCANNER ACTIVE badge, 5 live readouts, horizontal coloured multiplier card strip, Adjust Area, and START/STOP SCANNING buttons.',
    },
    {
      path: 'app/src/main/res/layout/overlay_region_selector.xml',
      content: RAW_overlayRegionSelectorXml,
      language: 'xml',
      summary:
        'Native draggable and resizable ROI scan area frame with SAVE and CANCEL buttons.',
    },
    {
      path: '.github/workflows/build-apk.yml',
      content: githubWorkflow,
      language: 'yaml',
      summary: 'GitHub Actions workflow compiling and uploading the signed release APK artifact.',
    },
    {
      path: 'app/src/main/assets/index.html',
      content: htmlAsset,
      language: 'html',
      summary: config.persistLocalStorage
        ? 'Original HTML/CSS/JS preserved with localStorage history persistence.'
        : 'Exact verbatim copy of your uploaded index.html.',
    },
    {
      path: 'app/src/main/res/drawable/overlay_bg_card.xml',
      content: overlayBgCardXml,
      language: 'xml',
      summary: 'Obsidian and dark red gradient card drawable with 1.5dp neon red border.',
    },
    {
      path: 'app/src/main/res/drawable/overlay_btn_scan.xml',
      content: overlayBtnScanXml,
      language: 'xml',
      summary: 'Crimson rounded button drawable for START SCANNING inside the floating overlay.',
    },
    {
      path: 'app/src/main/res/drawable/overlay_btn_stop.xml',
      content: RAW_overlayBtnStopXml,
      language: 'xml',
      summary: 'Dark crimson outlined drawable for STOP SCANNING inside the floating overlay.',
    },
    {
      path: 'app/src/main/res/drawable/overlay_btn_secondary.xml',
      content: RAW_overlayBtnSecondaryXml,
      language: 'xml',
      summary: 'Circular secondary button background for Adjust Area inside the overlay header.',
    },
    {
      path: 'app/src/main/res/drawable/overlay_region_frame.xml',
      content: RAW_overlayRegionFrameXml,
      language: 'xml',
      summary: 'Neon-red dashed ROI border drawable for aligning the recent multiplier history area.',
    },
    {
      path: 'app/src/main/res/drawable/overlay_resize_handle.xml',
      content: RAW_overlayResizeHandleXml,
      language: 'xml',
      summary: 'Corner resize knob drawable for resizing the ROI selection frame.',
    },
    {
      path: 'app/src/main/res/drawable/ic_overlay_area.xml',
      content: RAW_overlayAreaVectorXml,
      language: 'xml',
      summary: 'Vector crop/scan-area icon for opening the ROI selector from the overlay.',
    },
    {
      path: 'app/src/main/res/drawable/overlay_btn_close.xml',
      content: overlayBtnCloseXml,
      language: 'xml',
      summary: 'Circular dark red close button background drawable.',
    },
    {
      path: 'app/src/main/res/drawable/ic_overlay_close.xml',
      content: overlayCloseVectorXml,
      language: 'xml',
      summary: 'Vector X icon for closing the floating overlay window.',
    },
    {
      path: 'app/src/main/res/layout/activity_main.xml',
      content: activityMainXml,
      language: 'xml',
      summary: 'Full-screen obsidian WebView layout with system bar inset handling.',
    },
    {
      path: 'app/src/main/res/values/themes.xml',
      content: RAW_themesXml,
      language: 'xml',
      summary: 'SplashScreen, obsidian dark app theme, and transparent zero-UI consent Activity theme.',
    },
    {
      path: 'app/src/main/res/values/colors.xml',
      content: RAW_colorsXml,
      language: 'xml',
      summary: 'Brand obsidian/crimson palette plus Light Blue, Purple, and Pink multiplier tier colours.',
    },
    {
      path: 'app/src/main/res/values/strings.xml',
      content: withAppName(RAW_stringsXml),
      language: 'xml',
      summary: 'App label, notification channels, and Recent Multiplier Area Scanner labels.',
    },
    {
      path: 'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
      content: adaptiveIconXml,
      language: 'xml',
      summary: 'Android 8+ adaptive launcher icon XML.',
    },
    {
      path: 'app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml',
      content: adaptiveIconXml,
      language: 'xml',
      summary: 'Android 8+ round adaptive launcher icon XML.',
    },
    {
      path: 'app/proguard-rules.pro',
      content: proguardRules,
      language: 'text',
      summary: 'R8 keep rules for WebView JS bridge and ML Kit OCR classes.',
    },
    {
      path: 'settings.gradle.kts',
      content: settingsGradle,
      language: 'kotlin',
      summary: 'Gradle project settings.',
    },
    {
      path: 'build.gradle.kts',
      content: rootBuildGradle,
      language: 'kotlin',
      summary: 'Root Android Gradle Plugin 8.5.2 and Kotlin 1.9.24 declarations.',
    },
    {
      path: 'gradle.properties',
      content: gradleProperties,
      language: 'text',
      summary: 'AndroidX, Kotlin style, and JVM memory configuration.',
    },
    {
      path: 'gradle/wrapper/gradle-wrapper.properties',
      content: gradleWrapperProps,
      language: 'text',
      summary: 'Gradle 8.7 wrapper configuration.',
    },
    {
      path: 'keystore.properties.example',
      content: keystoreExample,
      language: 'text',
      summary: 'Template for release signing credentials.',
    },
    {
      path: 'scripts/generate-keystore.sh',
      content: generateKeystoreSh,
      language: 'bash',
      summary: 'Generates a 2048-bit RSA release keystore via keytool.',
    },
    {
      path: 'scripts/build-release-apk.sh',
      content: buildReleaseSh,
      language: 'bash',
      summary: 'Builds and locates the signed release APK.',
    },
    {
      path: '.gitignore',
      content: gitignore,
      language: 'text',
      summary: 'Prevents committing keystores and build outputs.',
    },
    {
      path: 'README.md',
      content: readme,
      language: 'text',
      summary: 'Complete production Kotlin architecture and signed release APK build guide.',
    },
  ];
}

const ICON_ASSET_MAP: Array<{url: string; zipPath: string}> = [
  {url: '/android-icons/ic_launcher-mdpi.png', zipPath: 'app/src/main/res/mipmap-mdpi/ic_launcher.png'},
  {url: '/android-icons/ic_launcher-hdpi.png', zipPath: 'app/src/main/res/mipmap-hdpi/ic_launcher.png'},
  {url: '/android-icons/ic_launcher-xhdpi.png', zipPath: 'app/src/main/res/mipmap-xhdpi/ic_launcher.png'},
  {url: '/android-icons/ic_launcher-xxhdpi.png', zipPath: 'app/src/main/res/mipmap-xxhdpi/ic_launcher.png'},
  {url: '/android-icons/ic_launcher-xxxhdpi.png', zipPath: 'app/src/main/res/mipmap-xxxhdpi/ic_launcher.png'},
  {url: '/android-icons/ic_launcher_round-mdpi.png', zipPath: 'app/src/main/res/mipmap-mdpi/ic_launcher_round.png'},
  {url: '/android-icons/ic_launcher_round-hdpi.png', zipPath: 'app/src/main/res/mipmap-hdpi/ic_launcher_round.png'},
  {url: '/android-icons/ic_launcher_round-xhdpi.png', zipPath: 'app/src/main/res/mipmap-xhdpi/ic_launcher_round.png'},
  {url: '/android-icons/ic_launcher_round-xxhdpi.png', zipPath: 'app/src/main/res/mipmap-xxhdpi/ic_launcher_round.png'},
  {url: '/android-icons/ic_launcher_round-xxxhdpi.png', zipPath: 'app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png'},
  {url: '/android-icons/ic_launcher_foreground-xxxhdpi.png', zipPath: 'app/src/main/res/drawable/ic_launcher_foreground.png'},
];

export async function downloadAndroidProjectZip(
  config: AndroidProjectConfig
): Promise<string> {
  const zip = new JSZip();
  const rootFolder = zip.folder('yono-panel-android');
  if (!rootFolder) {
    throw new Error('Could not initialize ZIP archive.');
  }

  const files = buildAndroidProjectFiles(config);
  for (const file of files) {
    const isScript = file.path.endsWith('.sh');
    rootFolder.file(
      file.path,
      file.content,
      isScript ? {unixPermissions: '755'} : undefined
    );
  }

  await Promise.all(
    ICON_ASSET_MAP.map(async ({url, zipPath}) => {
      try {
        const res = await fetch(url);
        if (res.ok) {
          const buf = await res.arrayBuffer();
          rootFolder.file(zipPath, buf);
        }
      } catch {
        // Skip binary icon gracefully if offline and uncached
      }
    })
  );

  const blob = await zip.generateAsync({type: 'blob'});
  const safeVersion = (config.versionName.trim() || '1.0.0').replace(
    /[^a-zA-Z0-9._-]/g,
    ''
  );
  const fileName = `yono-panel-android-v${safeVersion}.zip`;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

  return fileName;
}
