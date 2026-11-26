package com.musichelper.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import mobile.Mobile
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Hosts the Tonic web UI in a WebView, backed by the same Go server
 * used on desktop - started here on 127.0.0.1 inside this app's own
 * process via the gomobile-bound `mobile` package, so the app works fully
 * offline with no separate PC required.
 *
 * Live mic capture does NOT use the WebView's own getUserMedia: on-device
 * testing hit a known Android/Chromium WebView bug where its internal audio
 * capture fails with NotReadableError (an audio-permission-attribution
 * issue in the OS's AudioPolicyService, unrelated to whether the app holds
 * RECORD_AUDIO). Instead, mic capture happens natively here via
 * AudioRecord, streamed to the same /ws endpoint the browser build uses,
 * with results pushed into the page through a small JS bridge.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private val serverPort = 8080
    private val captureSampleRate = 44100

    // Per-chunk software gain applied to captured samples before analysis -
    // see the comment in beginRecording() for why this exists.
    private val targetPeak = 0.6f * 32768f
    private val maxGain = 12f
    private val noiseFloor = 50 // raw int16 magnitude; chunks quieter than this are left ungained

    // Text shared into the app ("Share -> Tonic"), waiting for the page to
    // collect it via AndroidAudio.takeSharedText().
    @Volatile private var pendingShare: String? = null

    private val httpClient = OkHttpClient()
    private var webSocket: WebSocket? = null
    private var audioRecord: AudioRecord? = null
    @Volatile private var recordThread: Thread? = null
    @Volatile private var capturing = false
    // Bumped on every start: a recording thread from an earlier session
    // (e.g. Live listening, just switched to the tuner) stops by itself.
    @Volatile private var captureSession = 0
    // "" = key/chord detection, "tuner" = pitch readings (sent to the server in the setup message).
    private var captureMode = ""

    private enum class MicPermissionPurpose { STARTUP, START_CAPTURE }
    private var micPermissionPurpose = MicPermissionPurpose.STARTUP

    private val requestMicPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            when (micPermissionPurpose) {
                MicPermissionPurpose.STARTUP -> loadApp()
                MicPermissionPurpose.START_CAPTURE ->
                    if (granted) startCapture(captureMode) else notifyJsError("Microphone permission was denied.")
            }
        }

    // Plain WebView doesn't show a file picker for <input type="file"> on
    // its own - it has to be driven manually via onShowFileChooser below,
    // which hands off to this launcher and reports the chosen file back
    // through the WebView-supplied callback.
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
            fileChooserCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
            fileChooserCallback = null
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) captureShare(intent)

        webView = WebView(this)
        // Match the dark UI so there's no white flash before the page paints.
        webView.setBackgroundColor(0xFF0B0D12.toInt())
        setContentView(webView)
        configureWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        // Start the embedded server on a background thread, then only load
        // the page once Start() has returned - its underlying net.Listen
        // is effectively instant, but this avoids any race with loadUrl.
        Thread {
            try {
                Mobile.start(serverPort.toLong())
            } catch (e: Exception) {
                e.printStackTrace()
            }
            runOnUiThread {
                micPermissionPurpose = MicPermissionPurpose.STARTUP
                requestMicPermissionThenLoad()
            }
        }.start()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (captureShare(intent)) {
            webView.evaluateJavascript("window.__onShare && window.__onShare()", null)
        }
    }

    private fun captureShare(intent: Intent?): Boolean {
        if (intent?.action != Intent.ACTION_SEND) return false
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return false
        if (text.isBlank()) return false
        pendingShare = text
        return true
    }

    override fun onDestroy() {
        stopCapture()
        super.onDestroy()
    }

    private fun configureWebView() {
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        // Behave like an app, not a web page: no pinch-zoom.
        webView.settings.setSupportZoom(false)
        webView.settings.builtInZoomControls = false
        webView.settings.displayZoomControls = false
        webView.addJavascriptInterface(JsBridge(), "AndroidAudio")
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                Log.d(TAG, "onPermissionRequest: ${request.resources.joinToString()}")
                runOnUiThread { request.grant(request.resources) }
            }

            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                Log.d(TAG, "console: ${message.message()} (${message.sourceId()}:${message.lineNumber()})")
                return true
            }

            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>,
                params: WebChromeClient.FileChooserParams?
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = callback
                // The File tab asks for audio; importing a backup asks for
                // .json, which most pickers don't tag reliably - allow any file.
                val types = params?.acceptTypes?.filter { it.isNotBlank() }.orEmpty()
                val mime = if (types.isEmpty() || types.any { it.startsWith("audio") || it.startsWith(".wav") || it.startsWith(".mp3") }) "audio/*" else "*/*"
                return try {
                    fileChooserLauncher.launch(mime)
                    true
                } catch (e: Exception) {
                    fileChooserCallback = null
                    false
                }
            }
        }
    }

    private fun requestMicPermissionThenLoad() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            == PackageManager.PERMISSION_GRANTED
        ) {
            loadApp()
        } else {
            requestMicPermission.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    private fun loadApp() {
        webView.loadUrl("http://127.0.0.1:$serverPort/")
    }

    /** Exposed to the page as `window.AndroidAudio`. */
    private inner class JsBridge {
        @JavascriptInterface
        fun startListening() = startWithMic("")

        /** Same mic capture, but the server answers with tuner readings ({"mode":"tuner",...}). */
        @JavascriptInterface
        fun startTuner() = startWithMic("tuner")

        private fun startWithMic(mode: String) {
            runOnUiThread {
                captureMode = mode
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED
                ) {
                    startCapture(mode)
                } else {
                    micPermissionPurpose = MicPermissionPurpose.START_CAPTURE
                    requestMicPermission.launch(Manifest.permission.RECORD_AUDIO)
                }
            }
        }

        @JavascriptInterface
        fun stopListening() {
            stopCapture()
        }

        @JavascriptInterface
        fun isDebugBuild(): Boolean = BuildConfig.DEBUG

        /** Shared text waiting to be picked up (once), or "" if none. */
        @JavascriptInterface
        fun takeSharedText(): String {
            val text = pendingShare ?: return ""
            pendingShare = null
            return text
        }

        /** Shares an exported file (backup) via the share sheet: WhatsApp, Drive, Quick Share... */
        @JavascriptInterface
        fun saveFile(name: String, mime: String, text: String) {
            runOnUiThread { shareFile(name, mime, text) }
        }

        /** Prints the page (its print layout - the set list / songbook); "Save as PDF" makes a file. */
        @JavascriptInterface
        fun printPage(title: String) {
            runOnUiThread {
                try {
                    val pm = getSystemService(PRINT_SERVICE) as PrintManager
                    pm.print(
                        title,
                        webView.createPrintDocumentAdapter(title),
                        PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build()
                    )
                } catch (e: Exception) {
                    Log.e(TAG, "printPage failed", e)
                }
            }
        }

        /** Opens a web page in the phone's browser (not inside the app). */
        @JavascriptInterface
        fun openUrl(url: String) {
            if (!url.startsWith("https://")) return
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) {
                    Log.e(TAG, "openUrl failed", e)
                }
            }
        }
    }

    /** Writes an exported file to the app's cache and opens the share sheet for it. */
    private fun shareFile(name: String, mime: String, text: String) {
        try {
            val dir = File(cacheDir, "exports").apply { mkdirs() }
            dir.listFiles()?.forEach { it.delete() } // only the latest export is kept
            val safe = name.replace(Regex("[\\/:*?\"<>|]"), " ").trim().ifEmpty { "Tonic export" }
            val file = File(dir, safe)
            file.writeText(text)
            val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, safe)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(send, safe))
        } catch (e: Exception) {
            Log.e(TAG, "shareFile failed", e)
        }
    }

    private fun startCapture(mode: String) {
        if (capturing) stopCapture() // switching between Live and the tuner
        capturing = true
        val session = ++captureSession

        val request = Request.Builder().url("ws://127.0.0.1:$serverPort/ws").build()
        webSocket = httpClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                ws.send("""{"sampleRate":$captureSampleRate,"mode":"$mode"}""")
                beginRecording(ws, session)
            }

            override fun onMessage(ws: WebSocket, text: String) {
                if (session == captureSession) notifyJsResult(text)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                Log.e(TAG, "websocket failure", t)
                if (session != captureSession) return
                capturing = false
                notifyJsError("Connection to analysis server failed: ${t.message}")
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (session == captureSession) capturing = false
            }
        })
    }

    @SuppressLint("MissingPermission") // capturing==true is only reached after RECORD_AUDIO is confirmed granted
    private fun beginRecording(ws: WebSocket, session: Int) {
        // Let the previous session's thread release the mic first (it stops within one chunk).
        recordThread?.join(500)
        val minBuf = AudioRecord.getMinBufferSize(
            captureSampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf == AudioRecord.ERROR || minBuf == AudioRecord.ERROR_BAD_VALUE) {
            notifyJsError("Could not configure microphone recording")
            capturing = false
            return
        }

        val recorder = createRecorder(minBuf)
        if (recorder == null) {
            notifyJsError("Microphone could not be initialized")
            capturing = false
            return
        }

        audioRecord = recorder
        recorder.startRecording()

        val thread = Thread {
            val chunkSamples = 2048
            val shortBuf = ShortArray(chunkSamples)

            // Level telemetry (logcat, tag TonicWeb) to diagnose
            // capture quality issues - e.g. clipping (peak pinned near
            // 32768, distorting harmonic content and throwing off key/chord
            // detection) vs. a too-quiet signal.
            var peak = 0
            var clipped = 0
            var sumSquares = 0.0
            var samplesSinceLog = 0
            var chunksSinceLog = 0
            var envPeak = 0f
            var currentGain = 1f

            while (capturing && session == captureSession) {
                val read = recorder.read(shortBuf, 0, chunkSamples)
                if (read <= 0) continue

                // On-device level telemetry (below) showed this device's MIC
                // source landing around rms 0.001-0.02 even during active
                // playing - close enough to the analysis pipeline's noise
                // floor that real tonal content couldn't reliably win out,
                // producing drifting/inaccurate key and chord detection.
                // Apply a per-chunk gain (peak-normalizing toward
                // targetPeak, capped at maxGain, skipped below the noise
                // floor so we don't amplify silence into false content)
                // before sending samples for analysis - independent of
                // whatever gain/AGC behavior this device's mic driver has.
                //
                // The gain follows a decaying peak envelope (instant attack,
                // ~0.3s release) and is ramped sample-by-sample from the
                // previous chunk's value. Jumping the gain at every 46ms
                // chunk boundary put a step discontinuity - a broadband
                // click - into the signal ~20 times a second, which smeared
                // energy across every pitch class and hurt chord detection.
                var chunkPeak = 0
                for (i in 0 until read) {
                    val abs = if (shortBuf[i] < 0) -shortBuf[i].toInt() else shortBuf[i].toInt()
                    if (abs > chunkPeak) chunkPeak = abs
                }
                envPeak = maxOf(chunkPeak.toFloat(), envPeak * 0.85f)
                val targetGain = if (envPeak > noiseFloor) {
                    (targetPeak / envPeak).coerceAtMost(maxGain)
                } else {
                    1f
                }
                val startGain = currentGain
                currentGain = targetGain

                val bytes = ByteArray(read * 4)
                val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
                for (i in 0 until read) {
                    val s = shortBuf[i]
                    val abs = if (s < 0) -s.toInt() else s.toInt()
                    if (abs > peak) peak = abs
                    if (abs >= 32760) clipped++
                    val gain = startGain + (targetGain - startGain) * (i + 1) / read
                    val gained = (s.toFloat() * gain / 32768f).coerceIn(-1f, 1f)
                    sumSquares += gained * gained
                    bb.putFloat(gained)
                }
                ws.send(ByteString.of(*bytes))

                samplesSinceLog += read
                chunksSinceLog++
                if (chunksSinceLog >= 20) { // roughly once a second at 2048 samples/chunk @44.1kHz
                    val rms = Math.sqrt(sumSquares / samplesSinceLog)
                    Log.d(TAG, "audio level: peak=$peak/32768 rms=${"%.4f".format(rms)} clipped=$clipped/$samplesSinceLog")
                    peak = 0
                    clipped = 0
                    sumSquares = 0.0
                    samplesSinceLog = 0
                    chunksSinceLog = 0
                }
            }
            try {
                recorder.stop()
            } catch (e: IllegalStateException) {
                // already stopped
            }
            recorder.release()
        }
        recordThread = thread
        thread.start()
    }

    /**
     * MIC applies this device's normal capture gain. UNPROCESSED was tried
     * first (in case MIC's voice-tuned processing was distorting musical
     * content) but on-device level telemetry showed it capturing near-
     * silence (peak ~20-300/32768, no gain applied at all) even during
     * active playing - the useful signal was likely being swamped by noise
     * floor, which explains unstable/wrong detection far better than
     * anything AGC-related. Reverted to MIC.
     */
    private fun createRecorder(minBuf: Int): AudioRecord? {
        val sources = intArrayOf(MediaRecorder.AudioSource.MIC)
        for (source in sources) {
            val recorder = AudioRecord(
                source, captureSampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, minBuf * 4
            )
            if (recorder.state == AudioRecord.STATE_INITIALIZED) {
                Log.d(TAG, "AudioRecord initialized with source=$source")
                return recorder
            }
            recorder.release()
        }
        return null
    }

    private fun stopCapture() {
        capturing = false
        webSocket?.close(1000, "stopped")
        webSocket = null
    }

    private fun notifyJsResult(json: String) {
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__nativeAudioResult && window.__nativeAudioResult(${JSONObject.quote(json)})", null
            )
        }
    }

    private fun notifyJsError(message: String) {
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__nativeAudioError && window.__nativeAudioError(${JSONObject.quote(message)})", null
            )
        }
    }

    companion object {
        private const val TAG = "TonicWeb"
    }
}
