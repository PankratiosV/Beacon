package com.beaconlaserapp.beacon

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After the phone restarts: turn the alerts back on if they were on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED && WatchService.wanted(c)) {
            try { WatchService.start(c) } catch (e: Exception) {}
        }
    }
}
