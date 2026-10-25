package com.isstiaung.intros

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.ServiceCompat

/**
 * Keeps a game running with the screen locked. A host's phone locks
 * mid-party; without a foreground service and a wake lock, Android throttles
 * the app and the clue clock stalls while the music runs on.
 */
class GameService : Service() {
    private var lock: PowerManager.WakeLock? = null
    private val renewer = Handler(Looper.getMainLooper())

    /** Renewed every five minutes; it lapses by itself at ten should the app die. */
    private val renew = object : Runnable {
        override fun run() {
            lock?.acquire(RENEW_MS * 2)
            renewer.postDelayed(this, RENEW_MS)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("game", "Game running", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = Notification.Builder(this, "game")
            .setContentTitle("Intros is running a game")
            .setContentText("Tap to go back to it")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        // The typed form needs Android 10; on 8 and 9 the three-argument call crashed.
        ServiceCompat.startForeground(this, 1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        if (lock == null) {
            lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "intros:game").apply {
                setReferenceCounted(false)
            }
            renew.run()
        }
        return START_NOT_STICKY
    }

    /** Swiped away from recents: let go of the music app and the phone's sound, then stop. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        Hub.get(this).conductor.detach(forget = false)
        stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        renewer.removeCallbacks(renew)
        lock?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private companion object {
        const val RENEW_MS = 5 * 60_000L
    }
}
