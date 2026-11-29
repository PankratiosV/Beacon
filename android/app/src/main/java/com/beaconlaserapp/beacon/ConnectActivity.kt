package com.beaconlaserapp.beacon

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlin.concurrent.thread

/**
 * Connect to Beacon: find it on the Wi-Fi, scan the QR code Beacon shows, or
 * type the address; then the web app password (the same one as in a browser).
 */
class ConnectActivity : ComponentActivity() {
    private lateinit var address: EditText
    private lateinit var password: EditText
    private lateinit var status: TextView
    private lateinit var foundBox: LinearLayout
    private var foundName: String? = null

    private val scan = registerForActivityResult(ScanContract()) { r ->
        val text = r.contents ?: return@registerForActivityResult
        val hp = BeaconApi.parseAddress(text)
        if (hp == null) {
            say("That QR code isn't a Beacon address.", Ui.RED)
        } else {
            address.setText("${hp.first}:${hp.second}")
            foundName = null
            say("Got it. Now enter Beacon's web app password.")
            password.requestFocus()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        Ui.edgeToEdge(this)
        super.onCreate(savedInstanceState)
        val (root, col) = Ui.page(this)
        Ui.title(this, col, "Connect to Beacon")
        Ui.text(this, col, "Your phone and the PC with Beacon must be on the same Wi-Fi. " +
            "In Beacon on the PC: Settings › Phone & Wi-Fi › turn on the web app, set a " +
            "password and press Allow on Wi-Fi.", top = 8)

        val find = Ui.card(this, col)
        Ui.text(this, find, "1. Find Beacon", Ui.TEXT, 16f, 0)
        Ui.button(this, find, "Find Beacon on this Wi-Fi") { findBeacons() }
        foundBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        find.addView(foundBox)
        Ui.button(this, find, "Scan the QR code in Beacon", primary = false) {
            scan.launch(ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt("Beacon › Settings › Phone & Wi-Fi shows the QR code")
                .setBeepEnabled(false)
                .setOrientationLocked(false))
        }
        address = Ui.field(this, find, "Or type it: 192.168.1.20:8765")

        val login = Ui.card(this, col)
        Ui.text(this, login, "2. Log in", Ui.TEXT, 16f, 0)
        password = Ui.field(this, login, "Beacon's web app password", password = true)
        Ui.button(this, login, "Connect") { connect() }
        status = Ui.text(this, col, "", top = 14)

        Prefs.server(this)?.let { address.setText("${it.host}:${it.port}") }
        setContentView(root)
    }

    private fun say(text: String, color: Int = Ui.MUTED) {
        status.text = text
        status.setTextColor(color)
    }

    private fun findBeacons() {
        say("Looking for Beacon on this Wi-Fi…")
        foundBox.removeAllViews()
        thread {
            val found = try { BeaconApi.find(this) } catch (e: Exception) { emptyList() }
            runOnUiThread {
                if (found.isEmpty()) {
                    say("No Beacon found. Check that this phone is on the shop's Wi-Fi, " +
                        "and that Beacon's web app is on and allowed on Wi-Fi. Or scan the QR " +
                        "code instead.", Ui.AMBER)
                }
                for (f in found) {
                    Ui.button(this, foundBox, "${f.name}  ·  ${f.host}", primary = false) {
                        address.setText("${f.host}:${f.port}")
                        foundName = f.name
                        say("${f.name} chosen. Now enter its password.")
                        password.requestFocus()
                    }
                }
                if (found.isNotEmpty()) say("Found ${found.size}. Tap one, then log in.")
            }
        }
    }

    private fun connect() {
        val hp = BeaconApi.parseAddress(address.text.toString())
            ?: return say("Find Beacon, scan its QR code, or type its address.", Ui.RED)
        val pw = password.text.toString()
        if (pw.isEmpty()) return say("Enter Beacon's web app password.", Ui.RED)
        say("Connecting…")
        val device = "Android app (${Build.MANUFACTURER} ${Build.MODEL})".take(40)
        thread {
            try {
                val token = BeaconApi.login(hp.first, hp.second, pw, device)
                val name = foundName ?: try {
                    BeaconApi.nameOf(BeaconApi.request(hp.first, hp.second, "/api/me", token).json)
                } catch (e: Exception) { "Beacon" }
                Prefs.saveServer(this, Server(hp.first, hp.second, token, name))
                runOnUiThread {
                    startActivity(Intent(this, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NEW_TASK))
                    finish()
                }
            } catch (e: Exception) {
                runOnUiThread { say(e.message ?: "Couldn't connect.", Ui.RED) }
            }
        }
    }
}
