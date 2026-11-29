package com.beaconlaserapp.beacon

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer

/** Beacon's five sounds (the same as the desktop app's, made by beacon/tones.py). */
object Sounds {
    val NAMES = linkedMapOf("chime" to "Chime", "bell" to "Bell", "dingdong" to "Ding-dong",
        "beeps" to "Beeps", "alarm" to "Alarm (loud)")

    private var player: MediaPlayer? = null

    private fun raw(key: String) = when (key) {
        "bell" -> R.raw.bell
        "dingdong" -> R.raw.dingdong
        "beeps" -> R.raw.beeps
        "alarm" -> R.raw.alarm
        else -> R.raw.chime
    }

    /** Play a sound now. evenSilent: on the alarm stream, which rings in silent mode. */
    @Synchronized
    fun play(c: Context, key: String, evenSilent: Boolean) {
        player?.release()
        val attrs = AudioAttributes.Builder()
            .setUsage(if (evenSilent) AudioAttributes.USAGE_ALARM
                      else AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        player = MediaPlayer.create(c.applicationContext, raw(key), attrs,
            c.getSystemService(android.media.AudioManager::class.java).generateAudioSessionId())
            ?.apply {
                setOnCompletionListener { it.release(); if (player === it) player = null }
                start()
            }
    }
}
