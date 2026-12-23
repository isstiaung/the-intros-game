package com.isstiaung.intros.engine;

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
 *  - The "gate" is the player's own pause (PAUSE: apps), with the phone's mute
 *    making the stop crisp; or, for players that must never stop, the mute
 *    alone (MUTE: browser tabs, which lose their player when paused). A song
 *    left running behind the mute is exposed by any volume press, since
 *    raising the volume cancels a mute, so only browsers do that, guarded.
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

  /** Hears about a clue as it plays, on the engine's own thread. */
  public interface ClipListener {
    /** The first note came out: the room's countdown starts now. */
    void onFirstNote(Clip clip);

    /**
     * The clue has run its length, said as the gate starts to close rather
     * than after: the close and the tail learning take a second or two, and
     * the room's clock sat at 0.0 with a Pause button all that time.
     */
    default void onClueEnd(Clip clip) {}
  }

  /** The cued song, as the player describes it. */
  public static final class Song {
    public String title = "";
    public String artist = "";
    public String album = "";
    public String year = "";
    public long durationMs = -1;
    /** The cover, when the player shares one. */
    public android.graphics.Bitmap artwork;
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
    /** Where a resumed clue picked up, in clue time; 0 from the top. */
    public long fromMs;
  }

  private final Context context;
  private volatile MediaController player;
  private volatile MediaController.TransportControls controls;
  private final Finder finder;
  private final Handler watchHandler;
  private final String pkg;
  private final String appLabel;
  private final AudioManager audio;
  /** Null until the host allows the microphone, which may be after the game has started. */
  private volatile Meter meter;
  private final MuteGuard mute;
  /** The gate in use. Picked from the route unless the host fixed it, and picked again when the speaker changes. */
  private volatile Control control;
  private final boolean followRoute;
  /** Set when a speaker comes or goes; the game thread deals with it at the next chance. */
  private volatile boolean routeChanged;
  private volatile boolean routeIsBluetooth;
  private final android.media.AudioDeviceCallback routeWatcher;
  private final android.content.BroadcastReceiver volumeGuard;
  private final Thread muteWatch;
  private volatile boolean watching = true;
  private final LinkKeeper link = new LinkKeeper();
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
  /** How long a paused player sits before a nudge; a test shortens it. */
  public volatile long nudgeAfterMs = NUDGE_AFTER_MS;
  /**
   * True while the engine itself has the player playing outside a clue: an ad
   * break, a nudge, a revive. Any other playing between clues is stray.
   */
  private volatile boolean onPurpose;
  /** True while the game thread is closing the gate itself; the stray guard then keeps out of its way. */
  private volatile boolean closing;
  /** A first note this long after the gate opens and there's none: give up rather than wait out the clock. */
  static final long NO_SOUND_MS = 8000;

  /** Set to end the running clue at once: a buzz, a pause, the reveal. */
  private volatile boolean stopRequested;

  /**
   * Guards the mute's hand-offs between the game thread, the player watcher
   * and the mute-watch, which each check some flags and then mute or unmute.
   */
  private final Object gateLock = new Object();

  /**
   * Whether a game is on. Between games the player is the host's own: no
   * guards, no tending, no silent Bluetooth stream. Left armed after a game,
   * the guard paused the host's Spotify every time they pressed play.
   */
  private volatile boolean armed;

  /** Where the song was when the last clue stopped, so carrying on picks up exactly there. */
  private volatile long stoppedAtPositionMs = -1;
  /** How much of that clue had played by then, by the engine's own count. */
  private volatile long stoppedCountedMs = -1;

  /** The stray guard's delayed unmute, kept so a clue opening the gate can cancel it. */
  private final Runnable strayUnmute = this::endStrayStop;

  private void endStrayStop() {
    synchronized (gateLock) {
      // If the game thread has since started a stop of its own, that stop owns the mute now.
      if (closing || inClip || onPurpose || control != Control.PAUSE) return;
      pausingOurselves = false;
      mute.unmute();
    }
  }

  /** The song the last cue parked, to catch the player having moved off it. */
  private volatile String cuedTitle = "";

  /**
   * `gate` null follows the route. It isn't called `control`: inside the
   * watchers below, that name meant this parameter and not the live field, so
   * the stray-play guard read null and never fired.
   */
  public ClipEngine(Context context, MediaController player, Finder finder, Meter meter, Control gate, Events events) {
    this.context = context;
    this.player = player;
    this.finder = finder;
    this.controls = player.getTransportControls();
    this.pkg = player.getPackageName();
    this.audio = context.getSystemService(AudioManager.class);
    this.meter = meter;
    this.mute = new MuteGuard(context);
    this.followRoute = gate == null;
    this.control = gate == null ? defaultControl(context, pkg) : gate;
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
        if (s == PlaybackState.STATE_PLAYING && armed && control == Control.PAUSE && !inClip && !onPurpose && !closing
            && !pausingOurselves && !isAd()) {
          stopStray();
          return;
        }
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
    // A Bluetooth speaker switched off, run flat or out of range, or one
    // connecting mid-game. Registering reports the current devices at once,
    // so only a real change of route counts.
    routeIsBluetooth = onBluetooth(context);
    routeWatcher = new android.media.AudioDeviceCallback() {
      @Override
      public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
        noticeRoute();
      }

      @Override
      public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
        noticeRoute();
      }
    };
    audio.registerAudioDeviceCallback(routeWatcher, watchHandler);
    // Raising the volume cancels a mute. With the mute as the only gate, the
    // song waiting behind it would be heard, so put the mute straight back.
    volumeGuard = new android.content.BroadcastReceiver() {
      @Override
      public void onReceive(Context c, android.content.Intent i) {
        holdMute();
      }
    };
    android.content.IntentFilter volume = new android.content.IntentFilter();
    volume.addAction("android.media.VOLUME_CHANGED_ACTION");
    volume.addAction("android.media.STREAM_MUTE_CHANGED_ACTION");
    if (android.os.Build.VERSION.SDK_INT >= 33) {
      // Exported: on Android 16 the system's volume broadcast never reached a
      // not-exported receiver. Safe, since holdMute() checks the real state.
      context.registerReceiver(volumeGuard, volume, null, watchHandler, Context.RECEIVER_EXPORTED);
    } else {
      context.registerReceiver(volumeGuard, volume, null, watchHandler);
    }
    // And a check that needs no broadcast at all.
    muteWatch = new Thread(() -> {
      try {
        while (watching) {
          holdMute();
          Thread.sleep(30);
        }
      } catch (InterruptedException ignored) {
        // Stopping.
      }
    }, "mute-watch");
    muteWatch.start();
    // A phone call takes the audio whatever the player does, and a ringing
    // phone has already spoiled the clue before anyone answers it.
    if (android.os.Build.VERSION.SDK_INT >= 31) {
      modeListener = mode -> {
        if (mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_IN_CALL
            || mode == AudioManager.MODE_IN_COMMUNICATION) {
          interruption = "call";
        }
      };
      audio.addOnModeChangedListener(context.getMainExecutor(), modeListener);
    } else {
      modeListener = null;
    }
  }

  private void noticeRoute() {
    boolean bt = onBluetooth(context);
    if (bt == routeIsBluetooth) return;
    routeIsBluetooth = bt;
    routeChanged = true;
  }

  /**
   * Between clues, after the speaker changed: the gate that suits the new
   * route, and the player put back how that gate needs it. Android pauses most
   * players when a Bluetooth speaker goes; one that must keep running (a
   * browser tab) is restarted under the mute at once, before it loses its
   * player.
   */
  private void adaptToRoute() throws InterruptedException {
    routeChanged = false;
    if (routeIsBluetooth && armed) link.start(); else link.stop();
    Control was = control;
    Control now = followRoute ? defaultControl(context, pkg) : control;
    if (now == Control.MUTE) {
      mute.mute();
      Thread.sleep(MuteGuard.SETTLE_MS);
      control = now;
      ensurePlaying();
      expectPlaying = true;
    } else {
      if (was == Control.MUTE) {
        // Running silently under the mute: park it, then give the sound back.
        parkQuietly();
        mute.unmute();
      }
      control = now;
      expectPlaying = false;
    }
    events.on("speaker-changed", (routeIsBluetooth ? "bluetooth" : "local") + " control=" + control
        + " routeLatencyMs=" + routeLatencyMs());
  }

  /** With the mute as the gate and the gate shut, put back a mute someone else lifted. */
  private void holdMute() {
    synchronized (gateLock) {
      if (!armed || control != Control.MUTE || inClip || onPurpose || !mute.isHeld()) return;
      if (audio.isStreamMute(AudioManager.STREAM_MUSIC)) return;
      mute.mute();
    }
    events.on("re-muted", "the mute was lifted between clues");
  }

  /**
   * The player started playing between clues without being asked: Spotify did
   * a moment after a skip, after the engine had already parked it, and played
   * the cued song to the room for 40 seconds. Shut it out at once, on the
   * watcher thread, and give the sound back once its buffer has run dry.
   */
  private void stopStray() {
    synchronized (gateLock) {
      mute.mute();
      pausingOurselves = true;
    }
    controls.pause();
    pausedSince = SystemClock.elapsedRealtime();
    events.on("stopped-stray-play", title());
    watchHandler.removeCallbacks(strayUnmute);
    watchHandler.postDelayed(strayUnmute, MuteGuard.DRAIN_MS);
  }

  /**
   * Starts or ends a game's hold on the player. Ending it gives the sound back:
   * a browser waiting behind the mute is paused under it first.
   */
  public void setArmed(boolean on) throws InterruptedException {
    if (armed == on) return;
    armed = on;
    if (on) {
      if (routeIsBluetooth) link.start();
      return;
    }
    link.stop();
    watchHandler.removeCallbacks(strayUnmute);
    if (mute.isHeld()) {
      if (playing()) parkQuietly();
      synchronized (gateLock) {
        pausingOurselves = false;
        mute.unmute();
      }
    }
  }

  /**
   * A meter started after the engine was: the host allowed the microphone
   * once the music app was already picked. Call it between clues, on the
   * game thread.
   */
  public void setMeter(Meter meter) {
    this.meter = meter;
  }

  /** Something took the audio since the last clue started: a call, another app, the player closing. */
  public String interruption() {
    return interruption;
  }

  /**
   * Apps get the pause, so the cued song waits paused and a volume press
   * between clues gives nothing away. Browsers get the mute: a paused tab
   * drops its player within a minute and can't be brought back.
   */
  public static Control defaultControl(Context context, String pkg) {
    return isBrowser(context, pkg) ? Control.MUTE : Control.PAUSE;
  }

  /** Opens any web page, not just its own service's links: a music app answers only for its own site. */
  public static boolean isBrowser(Context context, String pkg) {
    android.content.Intent web = new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse("https://example.com/"))
        .addCategory(android.content.Intent.CATEGORY_BROWSABLE)
        .setPackage(pkg);
    return !context.getPackageManager().queryIntentActivities(web, 0).isEmpty();
  }

  /**
   * Plays silence for as long as a game runs on Bluetooth. After ~30s with
   * nothing playing, Android lets the Bluetooth link sleep, and waking it
   * dropped about a second out of the start of a clue (the room heard the
   * first notes, a gap, then the rest). A silent stream keeps it awake. It
   * also means Android counts music as playing, so the volume keys adjust
   * the music, not the ringer.
   */
  private static final class LinkKeeper {
    private volatile boolean running;

    synchronized void start() {
      if (running) return;
      running = true;
      new Thread(() -> {
        int rate = 48000;
        AudioTrack track = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build();
        short[] silence = new short[rate / 10 * 2];
        try {
          track.play();
          while (running) track.write(silence, 0, silence.length);  // blocks while the buffer is full
        } finally {
          track.stop();
          track.release();
        }
      }, "link-keeper").start();
    }

    synchronized void stop() {
      running = false;
    }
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
    // "2": the pause gate has stopped by the mute since 25 Oct 2026, so its old tails no longer apply.
    return what + "2:" + pkg + ":" + (onBluetooth(context) ? "bt" : "local") + ":" + control;
  }

  public long tailMs() {
    // First guess from the probe: both gates now stop by the mute, which lands in ~0.14s.
    return prefs.getLong(key("tail"), 150);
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
      // The mute makes the stop: it lands in ~0.15s, where a player's own
      // pause sounds on for 0.3–0.5s. The pause follows underneath, and the
      // sound comes back once the player has run dry.
      closing = true;
      boolean quiet = false;
      try {
        for (int tries = 0; tries < 3; tries++) {
          synchronized (gateLock) {
            mute.mute();
            pausingOurselves = true;
          }
          try {
            controls.pause();
            waitFor(() -> !playing(), 3000);
            Thread.sleep(MuteGuard.DRAIN_MS);
          } finally {
            synchronized (gateLock) {
              pausingOurselves = false;
              mute.unmute();
            }
          }
          // A player mid-change (a skip landing, an ad handing over) can take
          // the pause and play on regardless. Check by ear once the mute is off.
          if (meter == null || !waitFor(() -> meter.silentForMs() < 50, 300)) {
            quiet = true;
            break;
          }
        }
        if (!quiet) {
          // Still sounding after three tries: keep the room shut out by the
          // mute rather than let the song play to it. The next clue's open
          // gives the sound back.
          synchronized (gateLock) {
            mute.mute();
          }
          events.on("stop-failed", title());
        }
      } finally {
        closing = false;
      }
      pausedSince = SystemClock.elapsedRealtime();
    }
  }

  private void openGate() throws InterruptedException {
    if (control == Control.MUTE) {
      ensurePlaying();
      synchronized (gateLock) {
        mute.unmute();
      }
    } else {
      // A stray-play stop may still hold the mute, or a stop that never went
      // quiet: this clue owns the sound now. Left held, the clue played into
      // the mute and was reported as no sound.
      watchHandler.removeCallbacks(strayUnmute);
      synchronized (gateLock) {
        pausingOurselves = false;
        if (mute.isHeld()) mute.unmute();
      }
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
    if (!armed) return null;
    if (!alive() && !revive()) return "player-gone";
    if (routeChanged) adaptToRoute();
    if (control == Control.MUTE) {
      // Muted throughout: the room hears nothing, the song never runs out.
      if (position() > 60_000) controls.seekTo(0);
    } else if (pausedSince > 0 && SystemClock.elapsedRealtime() - pausedSince > nudgeAfterMs) {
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
    onPurpose = true;
    try {
      Thread.sleep(MuteGuard.SETTLE_MS);
      controls.play();
      waitFor(this::playing, 3000);
      Thread.sleep(500);
      controls.seekTo(0);
      parkQuietly();
      events.on("nudged", title());
    } finally {
      onPurpose = false;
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
    onPurpose = true;
    try {
      press(android.view.KeyEvent.KEYCODE_MEDIA_PLAY);
      if (!waitFor(() -> finder.find(pkg) != null, 10_000)) {
        // The press may have started the music where the engine can't see it
        // (notification access gone, say). Stop it before the sound comes back.
        press(android.view.KeyEvent.KEYCODE_MEDIA_PAUSE);
        Thread.sleep(MuteGuard.DRAIN_MS);
        events.on("revive-failed", pkg);
        return false;
      }
      adopt(finder.find(pkg));
      waitFor(this::playing, 3000);
      controls.seekTo(0);
      waitFor(() -> position() < 1000, 2500);
      if (control == Control.PAUSE) parkQuietly();
      events.on("revived", title());
      return true;
    } finally {
      onPurpose = false;
      // In mute mode the room stays shut out between clues.
      if (control == Control.PAUSE) mute.unmute();
    }
  }

  /** The player's own media button, sent to it alone, even if it has been stopped. */
  private void press(int keycode) {
    long now = SystemClock.uptimeMillis();
    for (int action : new int[] {android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP}) {
      // Including a stopped app: swiping a player away from recents stops it on many phones.
      android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_MEDIA_BUTTON).setPackage(pkg)
          .addFlags(android.content.Intent.FLAG_INCLUDE_STOPPED_PACKAGES);
      intent.putExtra(android.content.Intent.EXTRA_KEY_EVENT, new android.view.KeyEvent(now, now, action, keycode, 0));
      context.sendBroadcast(intent);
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
    // A whole song left playing at the reveal ends here; the guard is back on.
    onPurpose = false;
    Cue cue = new Cue();
    if (!alive() && !revive()) {
      cue.problem = "player-gone";
      return cue;
    }
    if (routeChanged) adaptToRoute();
    expectPlaying = false;
    // An ad already on is heard out below, never muted or paused first.
    if (!isAd()) closeGate();
    try {
      for (int attempt = 0; attempt < 6 && !cue.ok && cue.problem.isEmpty(); attempt++) {
        if (isAd()) {
          // A break can run to several ads in a row: they don't use up the tries.
          if (cue.adBreaks < 20) attempt--;
          adBreak(cue);
          // The song after an ad starts out loud before the gate can shut: the
          // room has heard its opening, so it can't be a clue. Skip it.
          continue;
        } else {
          String before = songKey();
          if (!can(PlaybackState.ACTION_SKIP_TO_NEXT)) {
            // Not an ad and no skip on offer: the last song with repeat off, or a free tier's skip limit.
            cue.problem = onLastInQueue() ? "playlist-ended" : "no-skips-left";
            break;
          }
          boolean moved = skipFrom(before, cue, 8000);
          // The same recording twice running looks just like a skip that went
          // nowhere. One more skip tells them apart: past the twin, or still stuck.
          if (!moved && !stateIs(PlaybackState.STATE_ERROR) && !stateIs(PlaybackState.STATE_STOPPED)
              && !stateIs(PlaybackState.STATE_NONE) && can(PlaybackState.ACTION_SKIP_TO_NEXT)) {
            moved = skipFrom(before, cue, 4000);
          }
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
        waitFor(() -> position() < 1000, 2500);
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
        stoppedCountedMs = -1;
      }
      if (!cue.ok && cue.problem.isEmpty()) cue.problem = cue.repeats > 0 ? "all-played" : "no-song-found";
    } finally {
      expectPlaying = control == Control.MUTE;
    }
    cue.tookMs = SystemClock.elapsedRealtime() - t0;
    return cue;
  }

  /** Skips, and waits to see the player land on something else. False if it stayed where it was. */
  private boolean skipFrom(String before, Cue cue, long waitMs) throws InterruptedException {
    cue.lastSkipAt = SystemClock.elapsedRealtime();
    controls.skipToNext();
    cue.skips++;
    return waitFor(() -> !songKey().equals(before) || stateIs(PlaybackState.STATE_ERROR), waitMs);
  }

  /**
   * What tells one item in the player from the next. Not the title alone: two
   * versions of a song next to each other share it, and the skip from one to
   * the other was taken for a skip that went nowhere, which ended the game.
   */
  private String songKey() {
    MediaMetadata md = player.getMetadata();
    PlaybackState s = player.getPlaybackState();
    String id = md == null ? null : md.getString(MediaMetadata.METADATA_KEY_MEDIA_ID);
    return title() + "\u0001" + text(MediaMetadata.METADATA_KEY_ARTIST) + "\u0001" + text(MediaMetadata.METADATA_KEY_ALBUM)
        + "\u0001" + (id == null ? "" : id) + "\u0001" + (s == null ? -1 : s.getActiveQueueItemId());
  }

  /** An ad is heard, never muted or skipped: the room waits it out like a commercial break. */
  private void adBreak(Cue cue) throws InterruptedException {
    cue.adBreaks++;
    events.on("ad-break", title());
    onPurpose = true;
    try {
      playAdBreak();
    } finally {
      onPurpose = false;
    }
  }

  private void playAdBreak() throws InterruptedException {
    if (control == Control.MUTE) {
      ensurePlaying();
      mute.unmute();
    } else {
      controls.play();
    }
    long start = SystemClock.elapsedRealtime();
    // The time left, for the host's screen, whenever it moves by more than a
    // second against the clock: a new ad in the break, or the player stalling.
    long[] endsAt = {-1};
    waitFor(() -> {
      if (!isAd()) return true;
      long left = adLeftMs();
      long end = left < 0 ? -1 : SystemClock.elapsedRealtime() + left;
      if ((end < 0) != (endsAt[0] < 0) || Math.abs(end - endsAt[0]) > 1000) {
        endsAt[0] = end;
        events.on("ad-left", Long.toString(left));
      }
      return false;
    }, 600_000);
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
    return play(clipMs, 0, 0, null, null);
  }

  public Clip play(long clipMs, long fromMs, ClipListener listener) throws InterruptedException {
    return play(clipMs, fromMs, 0, listener, null);
  }

  /**
   * Ends the running clue now, wherever it is: someone buzzed, the host paused
   * or revealed. play() returns with problem "stopped", the song parked where
   * it stopped, so a resume picks up from there.
   */
  public void stop() {
    stopRequested = true;
  }

  /**
   * Plays `clipMs` of clue. From the top it starts `startAtMs` into the song
   * (0, or past an intro the host skipped). With `fromMs` it carries on a clue
   * that stopped (after a wrong guess): from exactly where the song was when
   * it stopped, with the time already heard counted. `wanted`, if given, is
   * asked before the gate opens and on every tick: a pause or a buzz that
   * lands while the clue is still setting up must not let it play.
   */
  public Clip play(long clipMs, long fromMs, long startAtMs, ClipListener listener,
      java.util.function.BooleanSupplier wanted) throws InterruptedException {
    stopRequested = false;
    onPurpose = false;
    Clip clip = new Clip();
    // The room stops its clock at the host's tap, but the sound already on its
    // way to the speaker was heard as well. Carrying on from the room's figure
    // played that much of the song again as new clue, every time a clue was
    // paused; the engine's own count of what it played has it right.
    if (fromMs > 0 && stoppedAtPositionMs >= 0 && stoppedCountedMs > fromMs) fromMs = Math.min(stoppedCountedMs, clipMs);
    clip.fromMs = fromMs;
    if (!alive() && !revive()) {
      clip.problem = "player-gone";
      return clip;
    }
    if (routeChanged) adaptToRoute();
    if (!cuedTitle.isEmpty() && !title().equals(cuedTitle)) {
      // Something moved the player off the cued song; playing this would give the wrong answer.
      clip.problem = "cue-lost";
      return clip;
    }
    interruption = null;
    // Where the clue starts in the song. A resume goes back to where the last
    // stop left it: under the mute a browser tab ran on, and a long-break
    // nudge parks the song at the start, so "wherever it is now" was wrong.
    long wanted0 = fromMs > 0 && stoppedAtPositionMs >= 0 ? stoppedAtPositionMs : Math.max(0, startAtMs);
    // Never so far in that the clue would run off the end into the next song:
    // a player takes a seek past the end as a skip.
    long length = durationMs();
    long target = length > 0 ? Math.min(wanted0, Math.max(0, length - clipMs - 2000)) : wanted0;
    if (canSeek()) {
      controls.seekTo(target);
      // Amazon reports its position ~0.6s ahead, so a stricter test never passes
      // for it and cost every Amazon clue 2.5s.
      waitFor(() -> Math.abs(position() - target) < 1000, 2500);
    }
    clip.leadMs = tailMs();
    long stopAt = clipMs - clip.leadMs;

    if (wanted != null && !wanted.getAsBoolean()) {
      clip.problem = "stopped";
      return clip;
    }
    if (fromMs >= stopAt) {
      // Nothing left of this clue to play: it ran out before the stop landed.
      clip.ok = true;
      clip.countedMs = fromMs;
      if (listener != null) listener.onClueEnd(clip);
      return clip;
    }

    sawPlaying = playing();
    selfPausedAt = -1;
    clip.openAt = clipOpenedAt = SystemClock.elapsedRealtime();
    synchronized (gateLock) {
      // Under the lock: the mute-watch must not re-mute between this and the open.
      inClip = true;
    }
    expectPlaying = true;
    openGate();
    try {
      long counted = Math.max(0, fromMs);
      long last = clip.openAt;
      long lastLookAt = clip.openAt;
      boolean wasStalled = false;
      while (counted < stopAt) {
        Thread.sleep(10);
        long now = SystemClock.elapsedRealtime();
        long dt = now - last;
        last = now;
        if (stopRequested || (wanted != null && !wanted.getAsBoolean())) {
          clip.problem = "stopped";
          break;
        }
        if (now - lastLookAt >= 250) {
          lastLookAt = now;
          // The song ran out, or something moved the player on: whatever is
          // playing now isn't the answer, so the room mustn't hear it as one.
          if (!cuedTitle.isEmpty() && !title().equals(cuedTitle)) {
            clip.problem = "cue-lost";
            break;
          }
          // Before Android 12 there's no word when a call comes: ask.
          if (android.os.Build.VERSION.SDK_INT < 31 && inCallMode()) interruption = "call";
        }
        if (interruption != null) {
          clip.problem = "interrupted:" + interruption;
          break;
        }
        if (routeChanged) {
          // The speaker went or came mid-clue: the room heard part of it, or
          // heard it from the wrong place. Stop, and let the host play it again.
          clip.problem = "interrupted:speaker-changed";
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
        if (clip.firstSoundAt < 0 && meter != null && now - clip.openAt > NO_SOUND_MS) {
          // The player says it's playing and nothing comes out: VLC looping a
          // broken file on repeat-one did this. Let the host cue another song.
          clip.problem = "no-sound";
          break;
        }
        // The clue starts with the first note, not the tap: a slow start or a
        // silent lead-in costs the room nothing.
        if (clip.firstSoundAt < 0) {
          if (meter == null) {
            if (playing() && position() > 0) clip.firstSoundAt = now;
          } else {
            long first = meter.firstSustainedSince(clip.openAt, 100);
            if (first > 0) clip.firstSoundAt = first;
          }
          if (clip.firstSoundAt < 0) continue;
          if (listener != null) listener.onFirstNote(clip);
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
          counted = Math.max(0, fromMs) + meter.soundingMsBetween(clip.firstSoundAt, now);
        } else if (!stalled) {
          counted += dt;
        }
        wasStalled = stalled;
      }
      clip.countedMs = counted;
      clip.ok = clip.problem.isEmpty();
      // Where the room stopped hearing the song, for a carry-on to pick up from.
      stoppedAtPositionMs = position();
      stoppedCountedMs = counted;
      if (clip.ok && listener != null) listener.onClueEnd(clip);
    } finally {
      clip.closeAt = SystemClock.elapsedRealtime();
      expectPlaying = false;
      closeGate();
      expectPlaying = control == Control.MUTE;
      inClip = false;
    }
    // Learn how much sound followed the close, so the next clue stops that
    // much sooner: the clue's own sound running on past the close, and nothing
    // after a gap. The meter hears the whole phone, and a notification chime
    // the music mute doesn't silence was once learned as a second of tail.
    if (meter != null && clip.ok) {
      long wait = clip.closeAt + 700 - SystemClock.elapsedRealtime();
      if (wait > 0) Thread.sleep(wait);
      for (long[] b : meter.burstsBetween(clip.closeAt - 100, clip.closeAt + 1500)) {
        if (b[0] <= clip.closeAt + 50) {
          // Sound still going at the end of the window is something else (a
          // ringtone, another app), not the clue running on.
          if (b[1] < clip.closeAt + 1200) learnTail(Math.max(0, b[1] - clip.closeAt));
          break;
        }
      }
    }
    return clip;
  }

  /**
   * The whole song, out loud, for the room to hear at the reveal: from the top
   * until stopWhole(). The stray-play guard stands aside meanwhile.
   */
  public void playWhole() throws InterruptedException {
    onPurpose = true;
    controls.seekTo(0);
    waitFor(() -> position() < 1000, 2500);
    openGate();
  }

  public void stopWhole() throws InterruptedException {
    try {
      closeGate();
    } finally {
      onPurpose = false;
    }
  }

  /** The song the player is on now: after a cue, the one the next clue will play. */
  public Song song() {
    Song song = new Song();
    song.title = title();
    song.artist = text(MediaMetadata.METADATA_KEY_ARTIST);
    if (song.artist.isEmpty()) song.artist = text(MediaMetadata.METADATA_KEY_ALBUM_ARTIST);
    song.album = text(MediaMetadata.METADATA_KEY_ALBUM);
    MediaMetadata md = player.getMetadata();
    if (md != null) {
      long year = md.getLong(MediaMetadata.METADATA_KEY_YEAR);
      if (year > 0) song.year = String.valueOf(year);
      song.durationMs = md.getLong(MediaMetadata.METADATA_KEY_DURATION);
      song.artwork = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
      if (song.artwork == null) song.artwork = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
    }
    return song;
  }

  /** The title the player shows now. */
  public String currentTitle() {
    return title();
  }

  /** The player's app, by name, as the host knows it: "Spotify", "Amazon Music". */
  public String appName() {
    return appLabel.isEmpty() ? pkg : appLabel;
  }

  /** Gives the phone's sound back and stops watching the player. */
  public void release() {
    try {
      player.unregisterCallback(watcher);
      audio.unregisterAudioDeviceCallback(routeWatcher);
      context.unregisterReceiver(volumeGuard);
      watching = false;
      link.stop();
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

  /** Whether the player takes a seek: Again, Skip intro and Carry on need one. */
  public boolean canSeek() {
    return can(PlaybackState.ACTION_SEEK_TO);
  }

  /** The current item's length, or 0 if the player doesn't say. */
  private long durationMs() {
    MediaMetadata md = player.getMetadata();
    return md == null ? 0 : Math.max(0, md.getLong(MediaMetadata.METADATA_KEY_DURATION));
  }

  private boolean inCallMode() {
    int mode = audio.getMode();
    return mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION;
  }

  /** A new night: songs from the last one may be clues again. */
  public void forgetPlayed() {
    played.clear();
  }

  /**
   * How long the ad on now has left, by the player's own clock, or -1 when it
   * doesn't say: no length, or a length no ad runs to.
   */
  public long adLeftMs() {
    MediaMetadata md = player.getMetadata();
    long duration = md == null ? 0 : md.getLong(MediaMetadata.METADATA_KEY_DURATION);
    long at = position();
    if (duration <= 0 || duration > 120_000 || at < 0) return -1;
    return Math.max(0, duration - at);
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
