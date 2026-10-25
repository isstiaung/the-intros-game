package com.isstiaung.introsprobe;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Keeps a game running with the screen off. A host's phone locks mid-party;
 * without a foreground service and a wake lock, Android throttles the app and
 * the clue clock stalls while the music runs on.
 */
public class ProbeService extends Service {
  private PowerManager.WakeLock lock;

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    NotificationManager nm = getSystemService(NotificationManager.class);
    nm.createNotificationChannel(new NotificationChannel("game", "Game running", NotificationManager.IMPORTANCE_LOW));
    Notification n = new Notification.Builder(this, "game")
        .setContentTitle("Intros Probe is running a game")
        .setSmallIcon(android.R.drawable.ic_media_play)
        .setOngoing(true)
        .build();
    if (android.os.Build.VERSION.SDK_INT >= 29) {
      startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
    } else {
      startForeground(1, n);
    }
    if (lock == null) {
      lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "intros:game");
      lock.acquire(60 * 60 * 1000L);
    }
    return START_NOT_STICKY;
  }

  @Override
  public void onDestroy() {
    if (lock != null && lock.isHeld()) lock.release();
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
