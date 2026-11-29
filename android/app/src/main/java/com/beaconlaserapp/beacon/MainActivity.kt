package com.beaconlaserapp.beacon

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge

/**
 * The main screen: Beacon's own web app (status, stats, appearance) with a
 * small bar on top for the app's Alerts and for connecting to another Beacon.
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var offline: LinearLayout
    private var server: Server? = null

    // Live status is on from the start: ask once for the notification it needs
    // (Android 13+); without it the app still works, just without the bar
    private val askNotify = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) {
        WatchService.update(this)
    }

    private fun askNotifyOnce() {
        if (android.os.Build.VERSION.SDK_INT < 33 || !Prefs.liveOn(this)) return
        if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED) return
        val p = getSharedPreferences("beacon", MODE_PRIVATE)
        if (p.getBoolean("asked_notify", false)) return
        p.edit().putBoolean("asked_notify", true).apply()
        askNotify.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        Ui.edgeToEdge(this)
        super.onCreate(savedInstanceState)
        server = Prefs.server(this)
        val s = server ?: run {
            startActivity(Intent(this, ConnectActivity::class.java))
            finish()
            return
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Ui.BG)
        }
        Ui.insets(root)
        val frame = FrameLayout(this)
        root.addView(frame, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        web = WebView(this).apply {
            setBackgroundColor(Ui.BG)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = true
            // The web app hides its own sound settings in here: the app's
            // Alerts play the sound, also with the phone locked
            settings.userAgentString = settings.userAgentString + " BeaconApp/1.0"
            // The page shows the app's Alerts bell and "This app" card through
            // this (no separate bar above it)
            addJavascriptInterface(Bridge(), "BeaconApp")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                    val u = r.url
                    // Stay on Beacon; anything else opens in the browser
                    if (u.host == s.host && u.port == s.port) return false
                    try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (e: Exception) {}
                    return true
                }

                override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
                    if (r.isForMainFrame) showOffline(true)
                }

                override fun onPageFinished(v: WebView, url: String) {
                    if (url.startsWith(s.url)) showOffline(false)
                }
            }
        }
        frame.addView(web)

        // Shown when Beacon can't be reached at all (not on the shop's Wi-Fi)
        offline = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Ui.BG)
            setPadding(Ui.dp(this@MainActivity, 24), Ui.dp(this@MainActivity, 60),
                Ui.dp(this@MainActivity, 24), 0)
            visibility = View.GONE
        }
        Ui.title(this, offline, "Can't reach Beacon", 22f)
        Ui.text(this, offline, "This phone needs to be on the same Wi-Fi as the PC with " +
            "Beacon, and Beacon must be running with its web app on.", top = 8)
        Ui.button(this, offline, "Try again") { load() }
        Ui.button(this, offline, "Connect to a different Beacon", primary = false) { reconnect() }
        frame.addView(offline)
        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })
        load()
    }

    override fun onResume() {
        super.onResume()
        WatchService.update(this)       // live status / alerts, if switched on
        askNotifyOnce()
    }

    private fun load() {
        val s = server ?: return
        showOffline(false)
        // Log the page in with the app's session (the cookie Beacon gave at Connect)
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setCookie(s.url, "beacon_session=${s.token}; Path=/")
            flush()
        }
        web.loadUrl(s.url + "/")
    }

    private fun showOffline(on: Boolean) {
        offline.visibility = if (on) View.VISIBLE else View.GONE
    }

    /** What Beacon's page can ask of the app. Only Beacon's own page is ever
     *  loaded in here (other links open in the browser). */
    inner class Bridge {
        @JavascriptInterface
        fun beaconName(): String = server?.name ?: "Beacon"

        @JavascriptInterface
        fun openAlerts() = runOnUiThread {
            startActivity(Intent(this@MainActivity, AlertsActivity::class.java))
        }

        @JavascriptInterface
        fun switchBeacon() = runOnUiThread { reconnect() }
    }

    private fun reconnect() {
        WatchService.stop(this)
        Prefs.forgetServer(this)
        startActivity(Intent(this, ConnectActivity::class.java))
        finish()
    }
}
