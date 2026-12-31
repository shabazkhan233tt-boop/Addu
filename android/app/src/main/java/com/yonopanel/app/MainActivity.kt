package com.yonopanel.app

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
    private lateinit var regionStore: ScanRegionStore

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
                        "Extracted $saved verified multiplier${if (saved == 1) "" else "s"} from gallery screenshot.",
                        saved
                    )
                    notifyCaptureStatus(
                        "success",
                        "Verified OCR complete: saved $saved multiplier${if (saved == 1) "" else "s"}."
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
                action = ScreenCaptureOcrService.ACTION_START_SCANNING
                putExtra(ScreenCaptureOcrService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureOcrService.EXTRA_RESULT_DATA, result.data)
            }
            ContextCompat.startForegroundService(this, captureIntent)
            notifyCaptureStatus("scanning", "MediaProjection granted — scanning recent multiplier area.")
        } else {
            val msg = "Screen capture permission denied. No values were captured or fabricated."
            repository.saveLastStatus("denied", msg, 0)
            notifyCaptureStatus("denied", msg)
        }
        syncOverlayStateToJs()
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
            try {
                startService(intent)
            } catch (_: Exception) {
            }
        }
    }

    private fun launchOverlayService(openRegionSelector: Boolean = false) {
        val intent = Intent(this, FloatingOverlayService::class.java).apply {
            action = if (openRegionSelector) {
                FloatingOverlayService.ACTION_OPEN_REGION_SELECTOR
            } else {
                FloatingOverlayService.ACTION_START
            }
        }
        ContextCompat.startForegroundService(this, intent)
    }

    private fun requestAndStartOverlay(openRegionSelector: Boolean = false) {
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

        launchOverlayService(openRegionSelector)
        syncOverlayStateToJs()
    }

    private fun requestRealScreenCapture() {
        if (ScreenCaptureOcrService.hasProjectionSession) {
            val resumeIntent = Intent(this, ScreenCaptureOcrService::class.java).apply {
                action = ScreenCaptureOcrService.ACTION_RESUME_SCANNING
            }
            try {
                startService(resumeIntent)
                notifyCaptureStatus("scanning", "Scanning recent multiplier area...")
                syncOverlayStateToJs()
                return
            } catch (_: Exception) {
            }
        }
        try {
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
            if (mgr != null) {
                screenCaptureLauncher.launch(mgr.createScreenCaptureIntent())
            } else {
                notifyCaptureStatus("error", "MediaProjectionManager is unavailable on this device.")
            }
        } catch (ex: Exception) {
            notifyCaptureStatus("error", "Failed to start MediaProjection prompt: ${ex.localizedMessage ?: "unknown error"}")
        }
    }

    private fun stopAreaScanner() {
        val intent = Intent(this, ScreenCaptureOcrService::class.java).apply {
            action = ScreenCaptureOcrService.ACTION_STOP_SCANNING
        }
        try {
            startService(intent)
        } catch (_: Exception) {
        }
        syncOverlayStateToJs()
    }

    private fun syncOverlayStateToJs() {
        val wv = webView ?: return
        val granted = Settings.canDrawOverlays(this)
        val running = FloatingOverlayService.isRunning
        val latest = repository.computeStats().latestValue?.let {
            String.format(java.util.Locale.US, "%.2fx", it)
        } ?: ""
        val snapshotJson = JSONObject.quote(
            repository.getDashboardSnapshotJson(ScreenCaptureOcrService.isScanning)
        )
        wv.post {
            wv.evaluateJavascript(
                "window.__onAndroidOverlayState && window.__onAndroidOverlayState($granted, $running, '$latest');",
                null
            )
            wv.evaluateJavascript(
                "window.__onAndroidScannerState && window.__onAndroidScannerState($snapshotJson);",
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
        fun startAreaScanner() {
            runOnUiThread { requestRealScreenCapture() }
        }

        @JavascriptInterface
        fun stopAreaScanner() {
            runOnUiThread { this@MainActivity.stopAreaScanner() }
        }

        @JavascriptInterface
        fun isAreaScannerActive(): Boolean = ScreenCaptureOcrService.isScanning

        @JavascriptInterface
        fun getScanRegionJson(): String = regionStore.toJsonString()

        @JavascriptInterface
        fun setScanRegionJson(json: String?): Boolean {
            val parsed = ScanRegion.fromJson(json) ?: return false
            regionStore.saveRegion(parsed)
            if (ScreenCaptureOcrService.hasProjectionSession) {
                val updateIntent = Intent(this@MainActivity, ScreenCaptureOcrService::class.java).apply {
                    action = ScreenCaptureOcrService.ACTION_UPDATE_REGION
                }
                try {
                    startService(updateIntent)
                } catch (_: Exception) {
                }
            }
            refreshOverlayDataIfRunning()
            syncOverlayStateToJs()
            return true
        }

        @JavascriptInterface
        fun openRegionSelector() {
            runOnUiThread { requestAndStartOverlay(openRegionSelector = true) }
        }

        @JavascriptInterface
        fun getScannerDashboardJson(): String =
            repository.getDashboardSnapshotJson(ScreenCaptureOcrService.isScanning)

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
            runOnUiThread { requestAndStartOverlay(false) }
        }

        @JavascriptInterface
        fun reopenOverlay() {
            runOnUiThread { requestAndStartOverlay(false) }
        }

        @JavascriptInterface
        fun stopOverlay() {
            runOnUiThread {
                val releaseIntent = Intent(this@MainActivity, ScreenCaptureOcrService::class.java).apply {
                    action = ScreenCaptureOcrService.ACTION_RELEASE_AND_STOP
                }
                try {
                    startService(releaseIntent)
                } catch (_: Exception) {
                }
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
        regionStore = ScanRegionStore(this)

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
                val now = System.currentTimeMillis()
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
                }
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
        // Intentionally leave FloatingOverlayService and active scanner alive while switching apps.
        super.onDestroy()
    }

    companion object {
        private const val LOCAL_ASSET_URL = "https://appassets.androidplatform.net/assets/index.html"
        const val EXTRA_TRIGGER_SCAN = "extra_trigger_scan"
    }
}
