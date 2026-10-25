package com.isstiaung.introsprobe.engine;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioManager;

/**
 * Mutes and unmutes the phone's media sound, and never leaves it muted.
 *
 * Mute-gating silences the whole phone between clues. If the app dies while
 * it holds that mute — a crash, Android killing it — the host's phone would
 * stay silent with nothing to tell them why. So the mute is written down
 * before it happens, and the next launch gives the sound back.
 */
public final class MuteGuard {
  private static final String PREFS = "engine";
  private static final String KEY = "mutedByUs";

  private final AudioManager audio;
  private final SharedPreferences prefs;

  public MuteGuard(Context context) {
    audio = context.getSystemService(AudioManager.class);
    prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  public void mute() {
    // Written synchronously, before muting: the record must survive the process dying a moment later.
    prefs.edit().putBoolean(KEY, true).commit();
    audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0);
  }

  public void unmute() {
    audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0);
    prefs.edit().putBoolean(KEY, false).commit();
  }

  public boolean isHeld() {
    return prefs.getBoolean(KEY, false);
  }

  /** How long a mute takes to land: a player started sooner can be heard. */
  static final long SETTLE_MS = 300;

  /** How long a paused player's buffer can keep sounding: Spotify's runs ~0.4s, a Bluetooth speaker's longer. */
  static final long DRAIN_MS = 700;

  /**
   * Call at every launch: true if a previous run died holding the mute, which
   * is now released. The player most likely ran on silently, so it is paused
   * first — through the media key, which reaches whatever is playing without
   * needing access to its session.
   */
  public boolean recover() {
    if (!isHeld()) return false;
    // Sent whether or not anything seems to be playing: Android's own answer
    // to that is unreliable, and pausing a paused player costs nothing.
    long now = android.os.SystemClock.uptimeMillis();
    audio.dispatchMediaKeyEvent(new android.view.KeyEvent(now, now, android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
    audio.dispatchMediaKeyEvent(new android.view.KeyEvent(now, now, android.view.KeyEvent.ACTION_UP, android.view.KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
    try {
      Thread.sleep(DRAIN_MS);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
    unmute();
    return true;
  }
}
