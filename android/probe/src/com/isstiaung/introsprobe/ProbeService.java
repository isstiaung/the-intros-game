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
  private final android.os.Handler renewer = new android.os.Handler(android.os.Looper.getMainLooper());
  /** How often the lock is renewed; it lapses on its own at twice this, should the app die. */
  private long renewMs = 5 * 60_000L;
  private final Runnable renew = new Runnable() {
    @Override
    public void run() {
      lock.acquire(2 * renewMs);
      renewer.postDelayed(this, renewMs);
    }
  };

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
      // A party runs for hours; a lock that simply timed out would let a long
      // game stall with the screen off. Renewed instead, never left open-ended.
      if (intent != null) renewMs = intent.getLongExtra("renewMs", renewMs);
      lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "intros:game");
      lock.setReferenceCounted(false);
      renew.run();
    }
    return START_NOT_STICKY;
  }

  @Override
  public void onDestroy() {
    renewer.removeCallbacks(renew);
    if (lock != null && lock.isHeld()) lock.release();
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
