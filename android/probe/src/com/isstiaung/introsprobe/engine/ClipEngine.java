package com.isstiaung.introsprobe.engine;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTimestamp;
import android.media.AudioTrack;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Plays intros through whatever music app is on the phone, as the host app will.
 *
 * Everything here was measured first with the probe:
 *  - Players misreport timing, so a clue is counted from the phone's real
 *    sound (the {@link Meter}) — from the very first note, which also absorbs
 *    slow starts and silent lead-ins.
 *  - A stall mid-clue (buffering, a quiet gap) stops the count rather than
 *    eating into the clue.
 *  - The next song is cued during the reveal, gate closed, so a slow network
 *    never delays the round itself.
 *  - The "gate" is either the phone's media mute (MUTE: the player never stops,
 *    so browser tabs and Spotify keep their sessions, and stops are crisp) or
 *    the player's own pause (PAUSE: for Bluetooth speakers, which apply mute
 *    themselves and fade it in slowly).
 *  - Ads are let through as ad breaks, never muted; songs that won't play are
 *    skipped; the end of a playlist, a repeat-one loop and running out of skips
 *    are reported rather than misbehaving.
 */
public final class ClipEngine {

  public enum Control { MUTE, PAUSE }

  /** Finds the player's current session: an app that dropped its session comes back with a new one. */
  public interface Finder {
    MediaController find(String pkg);
  }

  /** Things the host should hear about: ad breaks, songs skipped, interruptions. */
  public interface Events {
    void on(String event, String detail);
  }

  /** The next song, cued up and silent. */
  public static final class Cue {
    public boolean ok;
    public String problem = "";
    public String title = "";
    public String artist = "";
    public long tookMs;
    public int skips;
    public int adBreaks;
    public int unplayable;
    /** Songs passed over because this game had already played them. */
    public int repeats;
    /** elapsedRealtime of the last skip: from here on, any sound the room hears is the clue song leaking. */
    public long lastSkipAt = -1;
  }

  /** One clue as it actually played. */
  public static final class Clip {
    public boolean ok;
    public String problem = "";
    /** elapsedRealtime when the room was let in, and shut out again. */
    public long openAt = -1;
    public long closeAt = -1;
    /** When the first note actually came out. */
    public long firstSoundAt = -1;
    /** Clue time counted, and time not counted because the music had stalled. */
    public long countedMs;
    public long stallMs;
    public int stalls;
    /** How early the gate closed, to allow for the sound that follows it. */
    public long leadMs;
  }

  private final Context context;
  private volatile MediaController player;
  private volatile MediaController.TransportControls controls;
  private final Finder finder;
  private final Handler watchHandler;
  private final String pkg;
  private final String appLabel;
  private final AudioManager audio;
  private final Meter meter;
  private final MuteGuard mute;
  private final Control control;
  private final Events events;
  private final SharedPreferences prefs;
  /** Every song this game has cued: a player on repeat comes back round to them. */
  private final java.util.Set<String> played = new java.util.HashSet<>();
  private final HandlerThread watcherThread = new HandlerThread("player-watch");
  private final MediaController.Callback watcher;
  private final AudioManager.OnModeChangedListener modeListener;

  /** True while the player is meant to be running; a pause we didn't ask for is an interruption. */
  private volatile boolean expectPlaying;
  private volatile boolean pausingOurselves;
  /** A pause only counts once the player has been seen playing: a parked player reports its seek back to 0:00 as "paused". */
  private volatile boolean sawPlaying;
  /**
   * When the player stopped by itself mid-clue, or -1. Some players pause to
   * buffer (VLC on a slow stream reports "paused", not "buffering"), so a
   * pause first holds the clock, and only one that lasts ends the clue.
   */
  private volatile long selfPausedAt = -1;
  static final long PAUSE_GIVES_UP_MS = 5000;
  private volatile long clipOpenedAt;
  private volatile String interruption;
  public volatile boolean inClip;
  /** When the player was last parked paused, or -1: a long pause loses some players their session. */
  private volatile long pausedSince = -1;
  /** Spotify drops its session after ~9 minutes paused; well before that, the engine nudges it. */
  static final long NUDGE_AFTER_MS = 4 * 60_000;
  /** The song the last cue parked, to catch the player having moved off it. */
  private volatile String cuedTitle = "";

  public ClipEngine(Context context, MediaController player, Finder finder, Meter meter, Control control, Events events) {
    this.context = context;
    this.player = player;
    this.finder = finder;
    this.controls = player.getTransportControls();
    this.pkg = player.getPackageName();
    this.audio = context.getSystemService(AudioManager.class);
    this.meter = meter;
    this.mute = new MuteGuard(context);
    this.control = control;
    this.events = events;
    this.prefs = context.getSharedPreferences("engine", Context.MODE_PRIVATE);
    this.appLabel = labelOf(context, pkg);

    watcherThread.start();
    watchHandler = new Handler(watcherThread.getLooper());
    watcher = new MediaController.Callback() {
      @Override
      public void onPlaybackStateChanged(PlaybackState state) {
        if (state == null) return;
        int s = state.getState();
        if (inClip) events.on("player-state", s + "@" + (SystemClock.elapsedRealtime() - clipOpenedAt) + "ms");
        if (pausingOurselves || !expectPlaying) return;
        if (s == PlaybackState.STATE_PLAYING) {
          sawPlaying = true;
          selfPausedAt = -1;
        } else if (sawPlaying && selfPausedAt < 0 && (s == PlaybackState.STATE_PAUSED || s == PlaybackState.STATE_STOPPED)) {
          selfPausedAt = SystemClock.elapsedRealtime();
        }
      }

      @Override
      public void onSessionDestroyed() {
        interruption = "player-gone";
      }
    };
    player.registerCallback(watcher, watchHandler);
    // A phone call takes the audio whatever the player does.
    if (android.os.Build.VERSION.SDK_INT >= 31) {
      modeListener = mode -> {
        if (mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION) interruption = "call";
      };
      audio.addOnModeChangedListener(context.getMainExecutor(), modeListener);
    } else {
      modeListener = null;
    }
  }

  /** Something took the audio since the last clue started: a call, another app, the player closing. */
  public String interruption() {
    return interruption;
  }

  /**
   * Bluetooth speakers do their own fading, so they get the player's pause;
   * everything else the mute. Browsers always get the mute: a paused tab drops
   * its player within a minute and can't be brought back.
   */
  public static Control defaultControl(Context context, String pkg) {
    if (isBrowser(context, pkg)) return Control.MUTE;
    return onBluetooth(context) ? Control.PAUSE : Control.MUTE;
  }

  /** Opens any web page, not just its own service's links: a music app answers only for its own site. */
  public static boolean isBrowser(Context context, String pkg) {
    android.content.Intent web = new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse("https://example.com/"))
        .addCategory(android.content.Intent.CATEGORY_BROWSABLE)
        .setPackage(pkg);
    return !context.getPackageManager().queryIntentActivities(web, 0).isEmpty();
  }

  /** Whether music is currently going out over Bluetooth. */
  @SuppressWarnings("deprecation")
  public static boolean onBluetooth(Context context) {
    AudioManager audio = context.getSystemService(AudioManager.class);
    if (android.os.Build.VERSION.SDK_INT < 33) return audio.isBluetoothA2dpOn();
    AudioAttributes media = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build();
    for (AudioDeviceInfo d : audio.getAudioDevicesForAttributes(media)) {
      int t = d.getType();
      if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLE_SPEAKER || t == AudioDeviceInfo.TYPE_BLE_HEADSET
          || t == AudioDeviceInfo.TYPE_BLE_BROADCAST) {
        return true;
      }
    }
    return false;
  }

  /**
   * How long sound takes to reach the room on the current route — about 0.1s on
   * the phone's speaker, 0.3s on a Bluetooth speaker. The countdown on screen is
   * delayed by this so it runs with the music, not ahead of it.
   */
  public static long routeLatencyMs() {
    int rate = 48000;
    AudioTrack track = new AudioTrack.Builder()
        .setAudioAttributes(new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
        .setAudioFormat(new AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
        .setTransferMode(AudioTrack.MODE_STREAM)
        .build();
    short[] silence = new short[rate / 50 * 2];
    long written = 0;
    List<Long> samples = new ArrayList<>();
    AudioTimestamp ts = new AudioTimestamp();
    track.play();
    long end = SystemClock.elapsedRealtime() + 1200;
    while (SystemClock.elapsedRealtime() < end) {
      track.write(silence, 0, silence.length);
      written += silence.length / 2;
      if (track.getTimestamp(ts)) {
        double pending = (written - ts.framePosition) * 1000.0 / rate - (System.nanoTime() - ts.nanoTime) / 1e6;
        samples.add(Math.round(pending));
      }
    }
    long bufferMs = track.getBufferSizeInFrames() * 1000L / rate;
    track.stop();
    track.release();
    if (samples.isEmpty()) return -1;
    Collections.sort(samples);
    return samples.get(samples.size() / 2) - bufferMs;
  }

  /* ------------------------------------------------------------------ */
  /* Learned per app, route and gate: how much sound follows a close.   */

  private String key(String what) {
    return what + ":" + pkg + ":" + (onBluetooth(context) ? "bt" : "local") + ":" + control;
  }

  public long tailMs() {
    // First guesses from the probe: the mute lands in ~0.14s; a pause anywhere from 0.1s (Amazon) to 0.4s (Spotify).
    return prefs.getLong(key("tail"), control == Control.MUTE ? 140 : 300);
  }

  private void learnTail(long measured) {
    if (measured < 0 || measured > 1500) return;
    long old = prefs.getLong(key("tail"), -1);
    prefs.edit().putLong(key("tail"), old < 0 ? measured : (old + measured) / 2).apply();
  }

  /* ------------------------------------------------------------------ */
  /* The gate: whether the room can hear the player.                    */

  private void closeGate() throws InterruptedException {
    if (control == Control.MUTE) {
      mute.mute();
      // The mute takes ~0.15s to land. Until it has, nothing moves on: a skip
      // straight after it let the next song be heard, and so did starting a
      // stopped player.
      Thread.sleep(MuteGuard.SETTLE_MS);
      if (meter != null) waitFor(() -> meter.silentForMs() > 100, 700);
      ensurePlaying();
    } else {
      pausingOurselves = true;
      try {
        // A player mid-change (a skip landing, an ad handing over) can take
        // the pause and play on regardless; with a meter, check it went quiet.
        for (int tries = 0; tries < 3; tries++) {
          controls.pause();
          waitFor(() -> !playing(), 3000);
          if (meter == null || waitFor(() -> meter.silentForMs() > 150, 1500)) break;
        }
      } finally {
        pausingOurselves = false;
      }
      pausedSince = SystemClock.elapsedRealtime();
    }
  }

  private void openGate() throws InterruptedException {
    if (control == Control.MUTE) {
      ensurePlaying();
      mute.unmute();
    } else {
      pausedSince = -1;
      controls.play();
    }
  }

  private void ensurePlaying() throws InterruptedException {
    if (playing()) return;
    controls.play();
    waitFor(this::playing, 4000);
  }

  /* ------------------------------------------------------------------ */
  /* Long breaks: keeping the cued song ready.                          */

  /**
   * Call every half-minute or so while the room is between clues. A player
   * paused too long drops its session (Spotify after ~9 minutes), and one left
   * running muted would play the cued song out and move on; this keeps the
   * cued song at its start and its player alive. Null, or the problem.
   */
  public String tend() throws InterruptedException {
    if (!alive() && !revive()) return "player-gone";
    if (control == Control.MUTE) {
      // Muted throughout: the room hears nothing, the song never runs out.
      if (position() > 60_000) controls.seekTo(0);
    } else if (pausedSince > 0 && SystemClock.elapsedRealtime() - pausedSince > NUDGE_AFTER_MS) {
      nudge();
    }
    return null;
  }

  /** Whether the player's session is still there, taking up a new one if the app replaced it. */
  private boolean alive() {
    MediaController now = finder.find(pkg);
    if (now == null) return false;
    if (!now.getSessionToken().equals(player.getSessionToken())) adopt(now);
    return true;
  }

  private void adopt(MediaController c) {
    player.unregisterCallback(watcher);
    player = c;
    controls = c.getTransportControls();
    c.registerCallback(watcher, watchHandler);
  }

  /** A moment of the cued song with the phone muted, so the player counts as in use again. */
  private void nudge() throws InterruptedException {
    mute.mute();
    try {
      Thread.sleep(MuteGuard.SETTLE_MS);
      controls.play();
      waitFor(this::playing, 3000);
      Thread.sleep(500);
      controls.seekTo(0);
      parkQuietly();
      events.on("nudged", title());
    } finally {
      mute.unmute();
    }
  }

  /**
   * Brings back a player that dropped its session, with the phone muted: its
   * play button, which Spotify answers in ~2.3s (skip doesn't wake it). It
   * picks up the song it was on, the cued one, which is parked again.
   */
  private boolean revive() throws InterruptedException {
    mute.mute();
    try {
      long now = SystemClock.uptimeMillis();
      for (int action : new int[] {android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP}) {
        android.content.Intent press = new android.content.Intent(android.content.Intent.ACTION_MEDIA_BUTTON).setPackage(pkg);
        press.putExtra(android.content.Intent.EXTRA_KEY_EVENT,
            new android.view.KeyEvent(now, now, action, android.view.KeyEvent.KEYCODE_MEDIA_PLAY, 0));
        context.sendBroadcast(press);
      }
      if (!waitFor(() -> finder.find(pkg) != null, 10_000)) {
        events.on("revive-failed", pkg);
        return false;
      }
      adopt(finder.find(pkg));
      waitFor(this::playing, 3000);
      controls.seekTo(0);
      waitFor(() -> position() < 400, 2500);
      if (control == Control.PAUSE) parkQuietly();
      events.on("revived", title());
      return true;
    } finally {
      // In mute mode the room stays shut out between clues.
      if (control == Control.PAUSE) mute.unmute();
    }
  }

  /** Pause while muted, and let the player's buffer run out into the mute before anything unmutes. */
  private void parkQuietly() throws InterruptedException {
    pausingOurselves = true;
    try {
      controls.pause();
      waitFor(() -> !playing(), 3000);
      Thread.sleep(MuteGuard.DRAIN_MS);
    } finally {
      pausingOurselves = false;
    }
    pausedSince = SystemClock.elapsedRealtime();
  }

  /* ------------------------------------------------------------------ */
  /* Cueing the next song, during the reveal.                           */

  /**
   * Moves to the next song and leaves it at 0:00 with the room shut out, so the
   * clue can start at once — no skip, no buffering — when the host taps Play.
   */
  public Cue cueNext() throws InterruptedException {
    long t0 = SystemClock.elapsedRealtime();
    Cue cue = new Cue();
    if (!alive() && !revive()) {
      cue.problem = "player-gone";
      return cue;
    }
    expectPlaying = false;
    closeGate();
    try {
      for (int attempt = 0; attempt < 6 && !cue.ok && cue.problem.isEmpty(); attempt++) {
        if (isAd()) {
          adBreak(cue);
          // The song after an ad starts out loud before the gate can shut: the
          // room has heard its opening, so it can't be a clue. Skip it.
          continue;
        } else {
          String before = title();
          if (!can(PlaybackState.ACTION_SKIP_TO_NEXT)) {
            // Not an ad and no skip on offer: the last song with repeat off, or a free tier's skip limit.
            cue.problem = onLastInQueue() ? "playlist-ended" : "no-skips-left";
            break;
          }
          cue.lastSkipAt = SystemClock.elapsedRealtime();
          controls.skipToNext();
          cue.skips++;
          boolean moved = waitFor(() -> !title().equals(before) || stateIs(PlaybackState.STATE_ERROR), 8000);
          if (stateIs(PlaybackState.STATE_ERROR)) {
            cue.unplayable++;
            events.on("unplayable", errorMessage());
            continue;
          }
          if (!moved) {
            // Skip went nowhere: the last song of a playlist with repeat off, or repeat-one.
            cue.problem = stateIs(PlaybackState.STATE_STOPPED) || stateIs(PlaybackState.STATE_NONE) ? "playlist-ended" : "skip-went-nowhere";
            break;
          }
          if (isAd()) continue;  // landed on an ad: let it play, and the song after it is the next clue
        }
        if (isAd()) continue;
        String song = (title() + "\u0001" + text(MediaMetadata.METADATA_KEY_ARTIST)).toLowerCase(java.util.Locale.ROOT);
        if (played.contains(song)) {
          // The player has come back round, on repeat: the room has heard this one.
          cue.repeats++;
          continue;
        }
        // A real song. Park it at the very start, still shut out; in mute mode it
        // keeps running silently, which also keeps its start buffered.
        controls.seekTo(0);
        waitFor(() -> position() < 400, 2500);
        if (control == Control.MUTE) {
          ensurePlaying();
        } else {
          closeGate();
        }
        cue.ok = true;
        cue.title = title();
        cue.artist = text(MediaMetadata.METADATA_KEY_ARTIST);
        played.add(song);
        cuedTitle = cue.title;
      }
      if (!cue.ok && cue.problem.isEmpty()) cue.problem = cue.repeats > 0 ? "all-played" : "no-song-found";
    } finally {
      expectPlaying = control == Control.MUTE;
    }
    cue.tookMs = SystemClock.elapsedRealtime() - t0;
    return cue;
  }

  /** An ad is heard, never muted or skipped: the room waits it out like a commercial break. */
  private void adBreak(Cue cue) throws InterruptedException {
    cue.adBreaks++;
    events.on("ad-break", title());
    if (control == Control.MUTE) {
      ensurePlaying();
      mute.unmute();
    } else {
      controls.play();
    }
    long start = SystemClock.elapsedRealtime();
    waitFor(() -> !isAd(), 120_000);
    long over = SystemClock.elapsedRealtime();
    closeGate();
    events.on("ad-break-over", (over - start) + "ms"
        + (meter == null ? "" : " songHeardAfterMs=" + meter.soundingMsBetween(over, SystemClock.elapsedRealtime())));
  }

  /* ------------------------------------------------------------------ */
  /* Playing a clue.                                                    */

  /**
   * Lets the room hear `clipMs` of the cued song, counted from its first note
   * and only while it is actually sounding, then shuts the room out again.
   * Call again for "Again": it goes back to 0:00 first.
   */
  public Clip play(long clipMs) throws InterruptedException {
    Clip clip = new Clip();
    if (!alive() && !revive()) {
      clip.problem = "player-gone";
      return clip;
    }
    if (!cuedTitle.isEmpty() && !title().equals(cuedTitle)) {
      // Something moved the player off the cued song; playing this would give the wrong answer.
      clip.problem = "cue-lost";
      return clip;
    }
    interruption = null;
    controls.seekTo(0);
    waitFor(() -> position() < 350, 2500);
    clip.leadMs = tailMs();
    long stopAt = clipMs - clip.leadMs;

    sawPlaying = playing();
    selfPausedAt = -1;
    clip.openAt = clipOpenedAt = SystemClock.elapsedRealtime();
    inClip = true;
    expectPlaying = true;
    openGate();
    try {
      long counted = 0;
      long last = clip.openAt;
      boolean wasStalled = false;
      while (counted < stopAt) {
        Thread.sleep(10);
        long now = SystemClock.elapsedRealtime();
        long dt = now - last;
        last = now;
        if (interruption != null) {
          clip.problem = "interrupted:" + interruption;
          break;
        }
        long pausedAt = selfPausedAt;
        if (pausedAt > 0 && now - pausedAt > PAUSE_GIVES_UP_MS) {
          clip.problem = "interrupted:player-paused";
          break;
        }
        if (now - clip.openAt > clipMs + 20_000) {
          clip.problem = "never-finished";
          break;
        }
        // The clue starts with the first note, not the tap: a slow start or a
        // silent lead-in costs the room nothing.
        if (clip.firstSoundAt < 0) {
          if (meter == null) {
            if (playing() && position() > 0) clip.firstSoundAt = now;
          } else {
            long first = meter.firstSoundSince(clip.openAt);
            if (first > 0) clip.firstSoundAt = first;
          }
          if (clip.firstSoundAt < 0) continue;
        }
        // Stalled: buffering, or no sound for a while. The clue clock waits.
        boolean stalled = pausedAt > 0 || stateIs(PlaybackState.STATE_BUFFERING) || stateIs(PlaybackState.STATE_CONNECTING)
            || (meter != null && meter.silentForMs() > 350);
        if (stalled) {
          clip.stallMs += dt;
          if (!wasStalled) clip.stalls++;
        }
        if (meter != null) {
          // Only what actually sounded counts: the silence before a stall is
          // recognised as one would otherwise come off the clue.
          counted = meter.soundingMsBetween(clip.firstSoundAt, now);
        } else if (!stalled) {
          counted += dt;
        }
        wasStalled = stalled;
      }
      clip.countedMs = counted;
      clip.ok = clip.problem.isEmpty();
    } finally {
      clip.closeAt = SystemClock.elapsedRealtime();
      expectPlaying = false;
      closeGate();
      expectPlaying = control == Control.MUTE;
      inClip = false;
    }
    // Learn how much sound followed the close, so the next clue stops that much sooner.
    if (meter != null && clip.ok) {
      Thread.sleep(control == Control.MUTE ? 600 : 900);
      long[] span = meter.soundBetween(clip.closeAt, SystemClock.elapsedRealtime());
      if (span[1] > 0) learnTail(span[1] - clip.closeAt);
    }
    return clip;
  }

  /** Gives the phone's sound back and stops watching the player. */
  public void release() {
    try {
      player.unregisterCallback(watcher);
      if (modeListener != null) audio.removeOnModeChangedListener(modeListener);
      // Mute-gating left the player running silently; giving the sound back
      // first would play the room whatever comes next.
      if (mute.isHeld()) {
        controls.pause();
        waitFor(() -> !playing(), 3000);
        Thread.sleep(MuteGuard.DRAIN_MS);
      }
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    } finally {
      watcherThread.quitSafely();
      if (mute.isHeld()) mute.unmute();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Reading the player.                                                */

  /**
   * Whether the current item is an ad: the player stops offering skip and seek
   * for a short item, or names itself instead of an artist (Amazon titles its
   * ads "Amazon Music").
   */
  public boolean isAd() {
    String t = title();
    String a = text(MediaMetadata.METADATA_KEY_ARTIST);
    if (t.matches("(?i)(advertisement|ad|sponsored|spotify|ad break)")) return true;
    if (!appLabel.isEmpty() && (t.equalsIgnoreCase(appLabel) || a.equalsIgnoreCase(appLabel))) return true;
    MediaMetadata md = player.getMetadata();
    long duration = md == null ? -1 : md.getLong(MediaMetadata.METADATA_KEY_DURATION);
    PlaybackState s = player.getPlaybackState();
    boolean locked = s != null && !can(PlaybackState.ACTION_SKIP_TO_NEXT) && !can(PlaybackState.ACTION_SEEK_TO);
    return locked && duration > 0 && duration <= 65_000;
  }

  private boolean can(long action) {
    PlaybackState s = player.getPlaybackState();
    return s != null && (s.getActions() & action) != 0;
  }

  private boolean stateIs(int state) {
    PlaybackState s = player.getPlaybackState();
    return s == null ? state == PlaybackState.STATE_NONE : s.getState() == state;
  }

  /** Whether the player says it is on the last song of its queue; false if it doesn't share its queue. */
  private boolean onLastInQueue() {
    List<android.media.session.MediaSession.QueueItem> queue = player.getQueue();
    PlaybackState s = player.getPlaybackState();
    if (queue == null || queue.isEmpty() || s == null) return false;
    return s.getActiveQueueItemId() == queue.get(queue.size() - 1).getQueueId();
  }

  private boolean playing() {
    return stateIs(PlaybackState.STATE_PLAYING);
  }

  private String errorMessage() {
    PlaybackState s = player.getPlaybackState();
    CharSequence m = s == null ? null : s.getErrorMessage();
    return m == null ? "" : m.toString();
  }

  /** The player's position, carried forward from its last update while playing. */
  private long position() {
    PlaybackState s = player.getPlaybackState();
    if (s == null) return -1;
    long p = s.getPosition();
    if (s.getState() == PlaybackState.STATE_PLAYING && s.getLastPositionUpdateTime() > 0) {
      p += (long) ((SystemClock.elapsedRealtime() - s.getLastPositionUpdateTime()) * s.getPlaybackSpeed());
    }
    return p;
  }

  public String title() {
    return text(MediaMetadata.METADATA_KEY_TITLE);
  }

  private String text(String key) {
    MediaMetadata md = player.getMetadata();
    CharSequence v = md == null ? null : md.getText(key);
    return v == null ? "" : v.toString();
  }

  private static String labelOf(Context context, String pkg) {
    try {
      PackageManager pm = context.getPackageManager();
      return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
    } catch (PackageManager.NameNotFoundException e) {
      return "";
    }
  }

  interface Cond {
    boolean ok();
  }

  private static boolean waitFor(Cond cond, long timeoutMs) throws InterruptedException {
    long end = SystemClock.elapsedRealtime() + timeoutMs;
    while (SystemClock.elapsedRealtime() < end) {
      if (cond.ok()) return true;
      Thread.sleep(10);
    }
    return cond.ok();
  }

  public String describe() {
    return String.format(Locale.ROOT, "pkg=%s app=\"%s\" control=%s route=%s tail=%d",
        pkg, appLabel, control, onBluetooth(context) ? "bluetooth" : "local", tailMs());
  }
}
