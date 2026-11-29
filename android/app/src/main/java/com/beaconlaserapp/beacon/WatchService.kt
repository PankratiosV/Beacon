package com.beaconlaserapp.beacon

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Keeps an eye on Beacon in the background, for two things the user can turn
 * on separately (Alerts screen):
 *
 * - Live status: Beacon's status in the notification bar and on the lock
 *   screen ("Running · 45% · Walnut Coasters · 3:12", a progress bar in the status
 *   colour). On Android 16+ it's a Live Update: a chip in the status bar and
 *   a card at the top of the lock screen.
 * - Alerts: the chosen sound the moment a job finishes, even when locked.
 *
 * Two threads: one waits on Beacon's /api/events (answers at once when a job
 * finishes), the other reads /api/state every 2 s while the screen is on and
 * every 15 s while it's off (nobody sees the notification then). Only live
 * events sound: one older than a few seconds (the phone was away) never does.
 */
class WatchService : Service() {
    companion object {
        private const val ONGOING = 1
        private const val FINISHED = 2
        private const val CH_LIVE = "live"
        private const val CH_FINISHED = "finished"
        private const val MAX_AGE_MS = 8000
        private const val ACTION_STOP = "stop"

        fun wanted(c: Context) = Prefs.server(c) != null && (Prefs.alertsOn(c) || Prefs.liveOn(c))

        /** Start, or stop, depending on the switches in Alerts. */
        fun update(c: Context) {
            if (!wanted(c)) return stop(c)
            val i = Intent(c, WatchService::class.java)
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
        }

        fun start(c: Context) = update(c)

        fun stop(c: Context) {
            c.stopService(Intent(c, WatchService::class.java))
        }
    }

    @Volatile private var running = false
    private val threads = mutableListOf<Thread>()
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null
    @Volatile private var status: JSONObject? = null     // the last /api/state answer
    @Volatile private var problem: String? = null        // can't reach Beacon, logged out...
    private var shownKey = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            Prefs.setAlertsOn(this, false)
            Prefs.setLiveOn(this, false)
            stopSelf()
            return START_NOT_STICKY
        }
        channels()
        ServiceCompat.startForeground(this, ONGOING, buildOngoing(),
            if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
        if (!wanted(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        shownKey = ""
        if (!running) {
            running = true
            // Keep the CPU and Wi-Fi awake enough to hear Beacon with the screen off
            wake = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Beacon:listen").apply {
                    setReferenceCounted(false); acquire()
                }
            @Suppress("DEPRECATION")
            wifi = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
                .createWifiLock(if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                                else WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Beacon:listen").apply {
                    setReferenceCounted(false); acquire()
                }
            threads += thread(name = "beacon-events") { listenEvents() }
            threads += thread(name = "beacon-status") { followStatus() }
        }
        refresh()
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        threads.forEach { it.interrupt() }
        threads.clear()
        try { wake?.release() } catch (e: Exception) {}
        try { wifi?.release() } catch (e: Exception) {}
        super.onDestroy()
    }

    private fun sleep(ms: Long) = try { Thread.sleep(ms) } catch (e: InterruptedException) {}

    // ------------------------------------------------------------ status
    private fun followStatus() {
        val power = getSystemService(PowerManager::class.java)
        while (running) {
            val s = Prefs.server(this) ?: break
            try {
                val r = BeaconApi.request(s.host, s.port, "/api/state", s.token, timeoutMs = 4000)
                when (r.code) {
                    200 -> { status = r.json; problem = null }
                    401 -> problem = "Beacon logged this phone out. Open the app to connect again."
                    else -> problem = "Beacon answered ${r.code}"
                }
            } catch (e: InterruptedException) {
                break
            } catch (e: Exception) {
                problem = "Can't reach Beacon: is this phone on the shop's Wi-Fi?"
            }
            refresh()
            // Live while someone can see it; slow while the screen is off
            sleep(if (power?.isInteractive == true && Prefs.liveOn(this)) 2000 else 15000)
        }
    }

    // ------------------------------------------------------------ alerts
    private fun listenEvents() {
        var seq: Int? = null                // the first answer only says where we are
        var clockOff = Long.MIN_VALUE       // Beacon's clock minus ours (ms), freshest answer
        while (running) {
            val s = Prefs.server(this) ?: break
            try {
                val r = BeaconApi.request(s.host, s.port, "/api/events?after=${seq ?: -1}",
                    s.token, timeoutMs = 5000, readMs = 40000)
                if (r.code != 200) {
                    sleep(if (r.code == 401) 30000 else 5000)
                    continue
                }
                val now = (r.json.optDouble("now", 0.0) * 1000).toLong()
                clockOff = maxOf(clockOff, now - System.currentTimeMillis())
                val newSeq = r.json.optInt("seq", 0)
                val ev = r.json.optJSONObject("event")
                if (seq != null && newSeq > seq && ev != null && ev.optString("kind") == "finished") {
                    val at = (ev.optDouble("at", 0.0) * 1000).toLong()
                    val age = System.currentTimeMillis() + clockOff - at
                    if (age in -5000..MAX_AGE_MS && Prefs.alertsOn(this)) {
                        finished(ev.optString("name"), ev.optBoolean("test"))
                    }
                }
                seq = newSeq
            } catch (e: InterruptedException) {
                break
            } catch (e: Exception) {
                sleep(5000)
            }
        }
    }

    private fun finished(name: String, test: Boolean) {
        Sounds.play(this, Prefs.sound(this), Prefs.evenSilent(this))
        val n = NotificationCompat.Builder(this, CH_FINISHED)
            .setSmallIcon(R.drawable.ic_stat_beacon)
            .setContentTitle(if (test) "Test job finished" else "Job finished")
            .setContentText(name.ifEmpty { "The laser is free" })
            .setContentIntent(openApp())
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setColor(Ui.GREEN)
            .build()
        try {
            getSystemService(NotificationManager::class.java).notify(FINISHED, n)
        } catch (e: SecurityException) {}   // notifications not allowed: the sound still plays
    }

    // ------------------------------------------------- the notification
    private fun refresh() {
        val n = buildOngoing()
        val key = n.extras.getCharSequence(Notification.EXTRA_TITLE).toString() + "|" +
            n.extras.getCharSequence(Notification.EXTRA_TEXT) + "|" +
            n.extras.getInt(Notification.EXTRA_PROGRESS) + "|" + n.color
        if (key == shownKey) return         // nothing new: don't redraw (saves battery)
        shownKey = key
        try {
            getSystemService(NotificationManager::class.java).notify(ONGOING, n)
        } catch (e: SecurityException) {}
    }

    private fun clock(sec: Int): String {
        val h = sec / 3600; val m = sec % 3600 / 60; val s = sec % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
    }

    private fun buildOngoing(): Notification {
        val s = Prefs.server(this)
        val stop = PendingIntent.getService(this, 1,
            Intent(this, WatchService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = NotificationCompat.Builder(this, CH_LIVE)
            .setSmallIcon(R.drawable.ic_stat_beacon)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)   // readable on the lock screen
            .setContentIntent(openApp())
            .addAction(0, "Turn off", stop)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        val st = status
        if (!Prefs.liveOn(this) || st == null || problem != null) {
            // Alerts only, or no status yet
            return b.setContentTitle(if (Prefs.liveOn(this) && problem == null) "Beacon"
                                     else "Beacon alerts are on")
                .setContentText(problem ?: "Listening to ${s?.name ?: "Beacon"}")
                .build()
        }
        val state = st.optString("state")
        val color = try { Color.parseColor(st.optString("color", "#64748B")) } catch (e: Exception) { Ui.MUTED }
        val title = st.optString("title", "Beacon")
        val job = st.optString("job_name")
        val progress = if (st.isNull("progress")) -1 else st.optInt("progress", -1)
        val elapsed = st.optInt("elapsed", 0)
        val inJob = state == "busy" || state == "paused"
        val head = when {
            state == "busy" && progress >= 0 -> "$title · $progress%"
            else -> title
        }
        val line = when {
            inJob -> listOfNotNull(job.ifEmpty { null },
                if (elapsed > 0) clock(elapsed) else null).joinToString(" · ")
            else -> st.optString("subtitle")
        }
        b.setContentTitle(head).setContentText(line).setColor(color)
        if (st.optBoolean("test")) b.setSubText("Test mode")
        if (Build.VERSION.SDK_INT >= 36) {
            // Android 16 Live Update: a chip in the status bar, top of the lock screen
            b.setRequestPromotedOngoing(true)
            b.setShortCriticalText(when {
                state == "busy" && progress >= 0 -> "$progress%"
                state == "busy" -> "Running"
                else -> title
            })
            if (inJob) {
                b.setStyle(NotificationCompat.ProgressStyle()
                    .setProgressSegments(listOf(NotificationCompat.ProgressStyle.Segment(100).setColor(color)))
                    .setProgress(maxOf(0, progress))
                    .setProgressIndeterminate(progress < 0 && state == "busy"))
            }
        } else {
            // Before Android 16: the notification itself in the status colour
            b.setColorized(true)
            if (inJob) b.setProgress(100, maxOf(0, progress), progress < 0 && state == "busy")
        }
        return b.build()
    }

    private fun openApp(): PendingIntent = PendingIntent.getActivity(this, 0,
        Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun channels() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = getSystemService(NotificationManager::class.java)
        nm.deleteNotificationChannel("listening")          // the 1.0 name for it
        nm.createNotificationChannel(NotificationChannel(CH_LIVE, "Live status",
            NotificationManager.IMPORTANCE_LOW).apply {
            description = "Beacon's status in the notification bar and on the lock screen"
            setShowBadge(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        })
        nm.createNotificationChannel(NotificationChannel(CH_FINISHED, "Job finished",
            NotificationManager.IMPORTANCE_HIGH).apply {
            description = "A laser job finished (the app plays its own sound)"
            setSound(null, null)       // the chosen Beacon sound is played instead
            enableVibration(true)
        })
    }
}
