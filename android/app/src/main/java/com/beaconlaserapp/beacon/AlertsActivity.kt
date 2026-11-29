package com.beaconlaserapp.beacon

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.Switch
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts

/**
 * Alerts: a sound the moment a job finishes, even with the phone locked,
 * while it's on the shop's Wi-Fi. Nothing goes through Google or the internet:
 * the phone listens to Beacon directly.
 */
@SuppressLint("UseSwitchCompatOrMaterialCode")
class AlertsActivity : ComponentActivity() {
    private lateinit var onSwitch: Switch
    private lateinit var battery: TextView

    private val askNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        // whichever switch asked: start what's on (the sound plays even without it)
        if (onSwitch.isChecked) turnOn() else WatchService.update(this)
    }

    private fun needNotifyPermission() = Build.VERSION.SDK_INT >= 33 && checkSelfPermission(
        Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    override fun onCreate(savedInstanceState: Bundle?) {
        Ui.edgeToEdge(this)
        super.onCreate(savedInstanceState)
        val (root, col) = Ui.page(this)
        Ui.title(this, col, "Alerts & live status")
        Ui.text(this, col, "Works while this phone is on the same Wi-Fi as Beacon, also when " +
            "it's locked. A job that finished while the phone was away stays silent.", top = 8)

        val live = Ui.card(this, col)
        switch(live, "Live status in the notification bar", Prefs.liveOn(this)) { on ->
            Prefs.setLiveOn(this, on)
            if (on && needNotifyPermission()) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
            else WatchService.update(this)
        }
        Ui.text(this, live, "Running, paused or ready, with the job's progress and time " +
            "left, in the status bar and on the lock screen. On Android 16 it shows as a " +
            "Live Update at the top of the screen.", size = 12f)

        val main = Ui.card(this, col)
        onSwitch = switch(main, "Alert when a job finishes", Prefs.alertsOn(this)) { on ->
            if (on) {
                if (needNotifyPermission()) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
                else turnOn()
            } else {
                Prefs.setAlertsOn(this, false)
                WatchService.update(this)
            }
        }
        Ui.text(this, main, "Plays the sound below. Android keeps a small Beacon notification " +
            "while either switch is on: that's what lets it work with the screen off.",
            size = 12f)

        val sound = Ui.card(this, col)
        Ui.text(this, sound, "Sound", Ui.TEXT, 16f, 0)
        val group = RadioGroup(this)
        for ((key, label) in Sounds.NAMES) {
            group.addView(RadioButton(this).apply {
                text = label
                setTextColor(Ui.TEXT)
                textSize = 15f
                id = soundId(key)
                isChecked = Prefs.sound(this@AlertsActivity) == key
                setOnClickListener {
                    Prefs.setSound(this@AlertsActivity, key)
                    Sounds.play(this@AlertsActivity, key, Prefs.evenSilent(this@AlertsActivity))
                }
            })
        }
        sound.addView(group)
        switch(sound, "Ring even when the phone is on silent", Prefs.evenSilent(this)) { on ->
            Prefs.setEvenSilent(this, on)
        }
        Ui.text(this, sound, "Uses the alarm volume instead of the notification volume.",
            size = 12f)
        Ui.button(this, sound, "Play a test", primary = false) {
            Sounds.play(this, Prefs.sound(this), Prefs.evenSilent(this))
        }

        val rel = Ui.card(this, col)
        Ui.text(this, rel, "Reliability", Ui.TEXT, 16f, 0)
        battery = Ui.text(this, rel, "")
        Ui.button(this, rel, "Let Beacon run in the background", primary = false) {
            askBattery()
        }
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        val pm = getSystemService(PowerManager::class.java)
        val free = pm?.isIgnoringBatteryOptimizations(packageName) == true
        battery.text = if (free) "✓ Battery saving won't pause the alerts."
        else "Some phones pause apps in the background to save battery, which can make an " +
            "alert late or missed. Allow Beacon to run in the background:"
        battery.setTextColor(if (free) Ui.MUTED else Ui.AMBER)
    }

    private fun turnOn() {
        if (Prefs.server(this) == null) {
            onSwitch.isChecked = false
            return
        }
        Prefs.setAlertsOn(this, true)
        WatchService.update(this)
    }

    @SuppressLint("BatteryLife")
    private fun askBattery() {
        try {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    private fun switch(parent: LinearLayout, label: String, on: Boolean,
                       changed: (Boolean) -> Unit) = Switch(this).apply {
        text = label
        setTextColor(Ui.TEXT)
        textSize = 15f
        isChecked = on
        setOnCheckedChangeListener { _, v -> changed(v) }
        parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(this@AlertsActivity, 8) })
    }

    private fun soundId(key: String) = 1000 + Sounds.NAMES.keys.indexOf(key)
}
