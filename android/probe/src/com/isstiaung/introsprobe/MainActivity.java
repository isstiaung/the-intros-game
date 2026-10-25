package com.isstiaung.introsprobe;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Typeface;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.List;
import java.util.Locale;

/**
 * Throwaway probe: can one app drive whatever else is playing on the phone —
 * a music app or a browser tab — tightly enough for three-second intros?
 *
 * For a chosen media session it runs the game's own sequence a few times:
 * pause, skip, seek to 0, play, wait for real sound, stop at the clip limit.
 * It times each step two ways: what the player's session claims, and whether
 * the phone is actually producing music (AudioManager.isMusicActive), since a
 * player can say "playing" while it is still buffering.
 *
 * Driven from a computer:
 *   adb shell am start -n com.isstiaung.introsprobe/.MainActivity --es pkg com.spotify.music --ei rounds 3
 *   adb logcat -s IntrosProbe
 */
public class MainActivity extends Activity {
  static final String TAG = "IntrosProbe";

  private TextView out;
  private LinearLayout players;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private volatile boolean running;

  interface Cond {
    boolean ok();
  }

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setPadding(32, 48, 32, 32);

    Button grant = new Button(this);
    grant.setText("Grant notification access");
    grant.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
    root.addView(grant);

    Button find = new Button(this);
    find.setText("Find what's playing");
    find.setOnClickListener(v -> listPlayers());
    root.addView(find);

    // Measuring the phone's real output is what caught players misreporting
    // their own timing, so a friend's run should be able to do it too.
    Button meterToggle = new Button(this);
    meterToggle.setText("Measure real sound: off");
    meterToggle.setOnClickListener(v -> {
      if (!meter && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
        requestPermissions(new String[] {android.Manifest.permission.RECORD_AUDIO}, 1);
        return;
      }
      meter = !meter;
      meterToggle.setText("Measure real sound: " + (meter ? "on" : "off"));
    });
    root.addView(meterToggle);

    // For a friend running this on their phone: the results go back as text.
    Button share = new Button(this);
    share.setText("Share results");
    share.setOnClickListener(v -> shareResults());
    root.addView(share);

    players = new LinearLayout(this);
    players.setOrientation(LinearLayout.VERTICAL);
    root.addView(players);

    out = new TextView(this);
    out.setTypeface(Typeface.MONOSPACE);
    out.setTextSize(11);
    out.setTextIsSelectable(true);
    root.addView(out);

    ScrollView scroll = new ScrollView(this);
    scroll.addView(root);
    setContentView(scroll);

    // A run that died holding the phone's mute gets its sound back first thing.
    if (new com.isstiaung.intros.engine.MuteGuard(this).recover()) {
      log("RECOVERED a previous run died with the phone muted; sound restored");
    }
    // Re-created after the process died (a reinstall does this), Android hands
    // back the command that first opened the screen; running it again would
    // replay an old test. A new command arrives through onNewIntent.
    if (saved == null) handle(getIntent());
  }

  /** How long each clue is: 3s is the opening bid; the ladder goes up to 30s. */
  private volatile int clipMs = 3000;

  /** For a test, nudge a paused player sooner than the engine's 4 minutes; 0 leaves it. */
  private volatile long nudgeAfterMs;

  /** How often the game's wake lock is renewed; a test shortens it to see a renewal happen. */
  private volatile long renewMs = 5 * 60_000L;

  /** Whether the reveal tends the player; off, to test a session dropping and coming back. */
  private volatile boolean tendOn = true;

  /** For a test, the player's repeat mode to set first: 0 off, 1 one song, 2 the whole list; -1 leaves it. */
  private volatile int repeatMode = -1;

  /** Listen with the phone's own microphone too, to time what a Bluetooth speaker actually plays. */
  private volatile boolean earOn;
  private final Ear ear = new Ear();
  private boolean earRunning;

  /** The crash-safety test: take the mute, then die without letting go of it. */
  private void crashWhileMuted() {
    new com.isstiaung.intros.engine.MuteGuard(this).mute();
    log("CRASHTEST muted the phone; dying now");
    android.os.Process.killProcess(android.os.Process.myPid());
  }

  /**
   * A whole game as the host app will run it: during each reveal the next song
   * is cued silently; when the host taps Play the clue plays from its first
   * note; "Again" replays the last one from the top. The meter checks what the
   * room actually heard.
   */
  private void runGame(String pkg, int rounds, String controlName, boolean preload, int revealMs, int interruptRound,
      boolean meterOn) throws InterruptedException {
    MediaController c = find(pkg);
    if (c == null) {
      log("NO_SESSION pkg=" + pkg);
      return;
    }
    if (repeatMode >= 0) {
      // Test set-up only: players built on the support library take their repeat mode this way.
      Bundle b = new Bundle();
      b.putInt("android.support.v4.media.session.action.ARGUMENT_REPEAT_MODE", repeatMode);
      c.getTransportControls().sendCustomAction("android.support.v4.media.session.action.SET_REPEAT_MODE", b);
      log("REPEAT set to " + repeatMode);
      Thread.sleep(500);
    }
    com.isstiaung.intros.engine.Meter m = new com.isstiaung.intros.engine.Meter();
    boolean metered = meterOn && m.start();
    com.isstiaung.intros.engine.ClipEngine.Control ctl = "pause".equals(controlName)
        ? com.isstiaung.intros.engine.ClipEngine.Control.PAUSE
        : "mute".equals(controlName)
            ? com.isstiaung.intros.engine.ClipEngine.Control.MUTE
            : null;  // the engine picks from the route, and again if the speaker changes
    com.isstiaung.intros.engine.ClipEngine e = new com.isstiaung.intros.engine.ClipEngine(
        this, c, this::find, metered ? m : null, ctl, (ev, detail) -> log("EVENT " + ev + " " + detail));
    // The engine stands down between games; a probe game is a game.
    e.setArmed(true);
    if (nudgeAfterMs > 0) e.nudgeAfterMs = nudgeAfterMs;
    long route = com.isstiaung.intros.engine.ClipEngine.routeLatencyMs();
    earRunning = earOn && ear.start(this);
    log(String.format(Locale.ROOT, "GAME %s metered=%b preload=%b revealMs=%d routeLatencyMs=%d ear=%s",
        e.describe(), metered, preload, revealMs, route, earRunning ? ear.source : "off"));
    startForegroundService(new Intent(this, ProbeService.class).putExtra("renewMs", renewMs));
    try {
      com.isstiaung.intros.engine.ClipEngine.Cue last = null;
      for (int n = 1; n <= rounds; n++) {
        long revealStart = SystemClock.elapsedRealtime();
        com.isstiaung.intros.engine.ClipEngine.Cue cue = preload ? e.cueNext() : null;
        // The room argues over the answer; the host app tends the player meanwhile.
        long wait;
        while ((wait = revealStart + revealMs - SystemClock.elapsedRealtime()) > 0) {
          Thread.sleep(Math.min(wait, 10_000));
          if (tendOn && SystemClock.elapsedRealtime() < revealStart + revealMs) {
            String trouble = e.tend();
            if (trouble != null) log("TEND problem=" + trouble);
          }
        }
        // The host taps Play.
        long tapAt = SystemClock.elapsedRealtime();
        if (!preload) cue = e.cueNext();
        if (!cue.ok) {
          log(String.format(Locale.ROOT, "ROUND n=%d ok=false problem=%s skips=%d ads=%d unplayable=%d repeats=%d",
              n, cue.problem, cue.skips, cue.adBreaks, cue.unplayable, cue.repeats));
          break;
        }
        if (n == interruptRound) interruptSoon(e);
        // Anything the room heard between the last skip and the tap gave the clue away.
        long leakMs = 0;
        for (long[] b : m.burstsBetween(cue.lastSkipAt, tapAt)) leakMs += b[1] - b[0] + 10;
        String leak = metered && cue.lastSkipAt > 0 ? " leakMs=" + leakMs : "";
        com.isstiaung.intros.engine.ClipEngine.Clip clip = e.play(clipMs);
        if (!leak.isEmpty()) {
          StringBuilder at = new StringBuilder();
          java.text.SimpleDateFormat clock = new java.text.SimpleDateFormat("HH:mm:ss", Locale.ROOT);
          long wallOffset = System.currentTimeMillis() - SystemClock.elapsedRealtime();
          for (long[] b : m.burstsBetween(cue.lastSkipAt, tapAt)) {
            at.append(' ').append(clock.format(new java.util.Date(b[0] + wallOffset))).append('+').append(b[1] - b[0]).append("ms");
          }
          log("LEAK n=" + n + leak + (at.length() == 0 ? "" : " bursts:" + at));
        }
        logClip("ROUND", n, cue, clip, tapAt, m, metered);
        last = cue;
      }
      if (last != null) {
        long tapAt = SystemClock.elapsedRealtime();
        logClip("AGAIN", rounds + 1, last, e.play(clipMs), tapAt, m, metered);
      }
    } finally {
      e.release();
      m.stop();
      ear.stop();
      earRunning = false;
      stopService(new Intent(this, ProbeService.class));
    }
    log("DONE pkg=" + pkg);
  }

  private void logClip(String kind, int n, com.isstiaung.intros.engine.ClipEngine.Cue cue,
      com.isstiaung.intros.engine.ClipEngine.Clip clip, long tapAt, com.isstiaung.intros.engine.Meter m,
      boolean metered) throws InterruptedException {
    String heard = "meter=off";
    if (metered) {
      Thread.sleep(300);
      long[] span = m.soundBetween(clip.openAt - 50, clip.closeAt + 900);
      heard = span[0] < 0 ? "HEARD=0"
          : String.format(Locale.ROOT, "tapToSoundMs=%d SOUNDING=%d span=%d",
              span[0] - tapAt, m.soundingMsBetween(clip.openAt - 50, clip.closeAt + 900), span[1] - span[0]);
    }
    if (metered) {
      // Where the sound actually was, relative to the gate opening, to see any gap.
      StringBuilder parts = new StringBuilder();
      for (long[] b : m.burstsBetween(clip.openAt - 50, clip.closeAt + 900)) {
        parts.append(' ').append(b[0] - clip.openAt).append("..").append(b[1] - clip.openAt);
      }
      heard += " meterBursts:" + parts;
    }
    if (earRunning) {
      Thread.sleep(700);
      long[] b = ear.burst(clip.openAt, clip.closeAt + 1500);
      heard += b == null ? " ROOM=no-levels"
          : b[0] < 0 ? String.format(Locale.ROOT, " ROOM=unclear roomLevel=%.1fdB floor=%.1fdB", b[2] / 100.0, b[3] / 100.0)
          : String.format(Locale.ROOT, " ROOM=%d roomHeard=%d roomStartAfterOpen=%d roomEndAfterClose=%d roomLevel=%.1fdB floor=%.1fdB",
              b[1] - b[0], b[4], b[0] - clip.openAt, b[1] - clip.closeAt, b[2] / 100.0, b[3] / 100.0);
    }
    log(String.format(Locale.ROOT,
        "%s n=%d ok=%b problem=%s cueMs=%d skips=%d ads=%d unplayable=%d repeats=%d counted=%d stalls=%d stallMs=%d lead=%d %s title=\"%s\"",
        kind, n, clip.ok, clip.problem, kind.equals("AGAIN") ? -1 : cue.tookMs, kind.equals("AGAIN") ? 0 : cue.skips,
        kind.equals("AGAIN") ? 0 : cue.adBreaks, kind.equals("AGAIN") ? 0 : cue.unplayable, kind.equals("AGAIN") ? 0 : cue.repeats,
        clip.countedMs, clip.stalls, clip.stallMs, clip.leadMs, heard, cue.title));
  }

  /** Stands in for a phone call: takes the audio a second into the clue, gives it back shortly after. */
  private void interruptSoon(com.isstiaung.intros.engine.ClipEngine e) {
    new Thread(() -> {
      try {
        long end = SystemClock.elapsedRealtime() + 10_000;
        while (!e.inClip && SystemClock.elapsedRealtime() < end) Thread.sleep(10);
        Thread.sleep(1200);
        AudioManager audio = getSystemService(AudioManager.class);
        android.media.AudioFocusRequest req = new android.media.AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(new android.media.AudioAttributes.Builder()
                .setUsage(android.media.AudioAttributes.USAGE_VOICE_COMMUNICATION).build())
            .build();
        int granted = audio.requestAudioFocus(req);
        log("INTERRUPT took the audio, granted=" + (granted == AudioManager.AUDIOFOCUS_REQUEST_GRANTED));
        Thread.sleep(2500);
        audio.abandonAudioFocusRequest(req);
        log("INTERRUPT gave the audio back");
      } catch (InterruptedException ignored) {
        // Done.
      }
    }, "interrupt").start();
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    handle(intent);
  }

  @Override
  protected void onResume() {
    super.onResume();
    listPlayers();
  }

  private void shareResults() {
    String text;
    try {
      java.io.File f = new java.io.File(getFilesDir(), "probe.log");
      byte[] bytes = java.nio.file.Files.readAllBytes(f.toPath());
      text = new String(bytes, java.nio.charset.StandardCharsets.UTF_8);
    } catch (java.io.IOException e) {
      text = out.getText().toString();
    }
    Intent send = new Intent(Intent.ACTION_SEND);
    send.setType("text/plain");
    send.putExtra(Intent.EXTRA_SUBJECT, "Intros Probe results — " + android.os.Build.MODEL);
    send.putExtra(Intent.EXTRA_TEXT, "device=" + android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL
        + " android=" + android.os.Build.VERSION.RELEASE + "\n" + text);
    startActivity(Intent.createChooser(send, "Share results"));
  }

  private void handle(Intent intent) {
    if (intent.getBooleanExtra("crashtest", false)) {
      ui.postDelayed(this::crashWhileMuted, 600);
      return;
    }
    String game = intent.getStringExtra("game");
    if (game != null) {
      String control = intent.getStringExtra("control");
      boolean preload = intent.getBooleanExtra("preload", true);
      int rounds = intent.getIntExtra("rounds", 4);
      int reveal = intent.getIntExtra("reveal", 3000);
      int interruptRound = intent.getIntExtra("interruptRound", -1);
      boolean meterOn = intent.getBooleanExtra("meter", true);
      earOn = intent.getBooleanExtra("ear", false);
      repeatMode = intent.getIntExtra("repeat", -1);
      tendOn = intent.getBooleanExtra("tend", true);
      renewMs = intent.getLongExtra("renewMs", 5 * 60_000L);
      nudgeAfterMs = intent.getLongExtra("nudgeAfterMs", 0);
      clipMs = intent.getIntExtra("clip", 3000);
      ui.postDelayed(() -> background(() -> runGame(game, rounds, control, preload, reveal, interruptRound, meterOn)), 600);
      return;
    }
    // Test clean-up: put the music volume back where the host had it.
    int volume = intent.getIntExtra("musicVolume", -1);
    if (volume >= 0) {
      AudioManager audio = getSystemService(AudioManager.class);
      audio.setStreamVolume(AudioManager.STREAM_MUSIC, volume, 0);
      log("VOLUME music=" + audio.getStreamVolume(AudioManager.STREAM_MUSIC));
      return;
    }
    // Test clean-up: pause one named player. `cmd media_session dispatch pause`
    // goes to whichever app Android last sent media buttons to, not
    // necessarily the one playing, and once left VLC playing test tones.
    String pause = intent.getStringExtra("pause");
    if (pause != null) {
      MediaController c = find(pause);
      if (c != null) c.getTransportControls().pause();
      log((c == null ? "NO_SESSION" : "PAUSED") + " pkg=" + pause);
      return;
    }
    // Test set-up: set one player going, out loud, and leave it (e.g. to wait for an ad).
    String resume = intent.getStringExtra("resume");
    if (resume != null) {
      MediaController c = find(resume);
      if (c != null) c.getTransportControls().play();
      log((c == null ? "NO_SESSION" : "RESUMED") + " pkg=" + resume);
      return;
    }
    String wake = intent.getStringExtra("wake");
    if (wake != null) {
      boolean next = "next".equals(intent.getStringExtra("key"));
      boolean quiet = intent.getBooleanExtra("quiet", false);
      meter = intent.getBooleanExtra("meter", false);
      ui.postDelayed(() -> background(() -> wake(wake, next, quiet)), 600);
      return;
    }
    if (intent.getBooleanExtra("latency", false)) {
      ui.postDelayed(() -> background(this::outputLatency), 600);
      return;
    }
    int watch = intent.getIntExtra("watch", 0);
    if (watch > 0) {
      ui.postDelayed(() -> background(() -> watch(watch)), 600);
      return;
    }
    String pkg = intent.getStringExtra("pkg");
    if (pkg == null) return;
    int rounds = intent.getIntExtra("rounds", 3);
    int clip = intent.getIntExtra("clip", 3000);
    mark = intent.getBooleanExtra("mark", false);
    meter = intent.getBooleanExtra("meter", false);
    String mode = intent.getStringExtra("timing");
    timing = mode == null ? "position" : mode;
    if ("mute".equals(intent.getStringExtra("control"))) {
      ui.postDelayed(() -> background(() -> probeMuted(pkg, rounds, clip)), 600);
      return;
    }
    ui.postDelayed(() -> start(pkg, rounds, clip), 600);
  }

  /**
   * For browser tabs: never pause. A paused background tab is silent, and the
   * browser freezes or drops silent tabs — the session vanished and play()
   * stopped working. So the player keeps running the whole time and the room
   * hears it only between an unmute and a mute of the media stream.
   */
  private void probeMuted(String pkg, int rounds, int clipMs) throws InterruptedException {
    MediaController c = find(pkg);
    if (c == null) {
      log("NO_SESSION pkg=" + pkg + " (leave it playing, not paused)");
      return;
    }
    AudioManager audio = getSystemService(AudioManager.class);
    MediaController.TransportControls t = c.getTransportControls();
    audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0);
    boolean metered = meter && startMeter();
    try {
      PlaybackState first = c.getPlaybackState();
      log(String.format(Locale.ROOT, "MUTED_PROBE pkg=%s state=%s actions=%d metered=%b",
          pkg, stateName(first), first == null ? 0 : first.getActions(), metered));
      if (notPlaying(c)) {
        t.play();
        boolean resumed = waitFor(() -> !notPlaying(c), 4000);
        log("RESUME_FROM_BACKGROUND worked=" + resumed);
      }
      Thread.sleep(800);

      for (int n = 1; n <= rounds + 1; n++) {
        boolean again = n == rounds + 1;
        String before = title(c);
        long t1 = SystemClock.elapsedRealtime();
        long skipMs = -1;
        if (!again) {
          t.skipToNext();
          boolean changed = waitFor(() -> !same(title(c), before), 8000);
          skipMs = changed ? SystemClock.elapsedRealtime() - t1 : -1;
        }
        // Back to the very start while still silent, and only then let the room hear it.
        long t2 = SystemClock.elapsedRealtime();
        t.seekTo(0);
        boolean atStart = waitFor(() -> {
          PlaybackState s = c.getPlaybackState();
          return s != null && s.getState() == PlaybackState.STATE_PLAYING && position(s) < 350;
        }, 3000);
        long seekMs = SystemClock.elapsedRealtime() - t2;
        long posAtUnmute = position(c.getPlaybackState());
        long unmuteAt = SystemClock.elapsedRealtime();
        audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0);
        // The clue runs from the unmute: the song is already moving, so sound is immediate.
        Thread.sleep(clipMs);
        long muteAt = SystemClock.elapsedRealtime();
        audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0);
        long posAtMute = position(c.getPlaybackState());
        String heard = "meter=off";
        if (metered) {
          Thread.sleep(700);
          long[] span = soundBetween(unmuteAt - 50, muteAt + 600, -5500);
          heard = span[0] < 0 ? "meter=silent"
              : String.format(Locale.ROOT, "soundAfterUnmuteMs=%d tailAfterMuteMs=%d HEARD=%d",
                  span[0] - unmuteAt, span[1] - muteAt, span[1] - span[0]);
        }
        MediaMetadata md = c.getMetadata();
        boolean alive = find(pkg) != null;
        log(String.format(Locale.ROOT,
            "%s pkg=%s n=%d skipMs=%d seekMs=%d atStart=%b posAtUnmute=%d posAtMute=%d state=%s %s alive=%b title=\"%s\" artist=\"%s\" durationMs=%d",
            again ? "AGAIN" : "ROUND", pkg, n, skipMs, seekMs, atStart, posAtUnmute, posAtMute, stateName(c.getPlaybackState()),
            heard, alive, title(c), text(md, MediaMetadata.METADATA_KEY_ARTIST),
            md == null ? -1 : md.getLong(MediaMetadata.METADATA_KEY_DURATION)));
        // Between rounds the song keeps playing, silently, which keeps the tab alive.
        Thread.sleep(2500);
      }
    } finally {
      metering = false;
      t.pause();
      Thread.sleep(300);
      audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0);
    }
    log("DONE pkg=" + pkg);
  }

  /**
   * How a clip decides when to stop:
   *   position — when the player says it has reached the clip length (naive);
   *   offset   — the same, corrected by what was measured for that app;
   *   meter    — from the phone's real sound, less the app's learned tail.
   */
  private volatile String timing = "position";

  /**
   * Measured 2026-10-25 with the output meter: Spotify sounds ~0.39s past its
   * pause; Amazon's position runs ~0.66s ahead of what it plays. Stop that much
   * earlier or later to be heard for the clip length.
   */
  private static long offsetFor(String pkg) {
    switch (pkg) {
      case "com.spotify.music": return -390;
      case "com.amazon.mp3": return 660;
      default: return 0;
    }
  }

  /** Each app's sound after a pause, learned as clips run; starts from a guess. */
  private final java.util.Map<String, Long> tails = new java.util.HashMap<>();

  private long tailFor(String pkg) {
    Long t = tails.get(pkg);
    return t == null ? 300 : t;
  }

  private void learnTail(String pkg, long measured) {
    if (measured < 0 || measured > 1500) return;
    Long t = tails.get(pkg);
    tails.put(pkg, t == null ? measured : (t + measured) / 2);
  }

  /** The first moment after `from` that the output was above the threshold, or -1. */
  private long firstSoundSince(long from, int thresholdMb) {
    synchronized (levels) {
      for (long[] s : levels) if (s[0] >= from && s[1] > thresholdMb) return s[0];
    }
    return -1;
  }

  /** Meter the phone's real output alongside the players' own reports. */
  private volatile boolean meter;

  /** Output level samples: [elapsedRealtime ms, rms in millibels], every ~10ms while metering. */
  private final java.util.List<long[]> levels = java.util.Collections.synchronizedList(new java.util.ArrayList<>());
  private volatile boolean metering;

  /** Starts sampling the output mix. False if the phone won't allow it. */
  private boolean startMeter() {
    try {
      android.media.audiofx.Visualizer v = new android.media.audiofx.Visualizer(0);
      v.setCaptureSize(android.media.audiofx.Visualizer.getCaptureSizeRange()[0]);
      v.setMeasurementMode(android.media.audiofx.Visualizer.MEASUREMENT_MODE_PEAK_RMS);
      v.setEnabled(true);
      metering = true;
      levels.clear();
      new Thread(() -> {
        /*
         * The raw waveform, not the RMS measurement: Android holds the last
         * RMS reading for up to two seconds after audio stops, which made a
         * stop look 1.9s late. The waveform goes to silence once no audio flows.
         */
        byte[] wave = new byte[v.getCaptureSize()];
        try {
          while (metering) {
            v.getWaveForm(wave);
            double sum = 0;
            for (byte b : wave) {
              int d = (b & 0xff) - 128;
              sum += d * d;
            }
            double rms = Math.sqrt(sum / wave.length);
            // Millibels relative to full scale (128), with silence at the floor.
            long mb = rms < 0.5 ? -9600 : Math.round(2000 * Math.log10(rms / 128));
            levels.add(new long[] {SystemClock.elapsedRealtime(), mb});
            Thread.sleep(10);
          }
        } catch (InterruptedException ignored) {
          // Stopping.
        } finally {
          v.release();
        }
      }).start();
      return true;
    } catch (Throwable t) {
      log("METER_UNAVAILABLE " + t);
      return false;
    }
  }

  /** First and last time the output was above the threshold between two moments. */
  private long[] soundBetween(long from, long to, int thresholdMb) {
    long first = -1, last = -1;
    synchronized (levels) {
      for (long[] s : levels) {
        if (s[0] < from || s[0] > to) continue;
        if (s[1] > thresholdMb) {
          if (first < 0) first = s[0];
          last = s[0];
        }
      }
    }
    return new long[] {first, last};
  }

  private int quietestLevel() {
    int min = 0;
    synchronized (levels) {
      for (long[] s : levels) min = (int) Math.min(min, s[1]);
    }
    return min;
  }

  /** Beep before a run, so a microphone recording can be lined up with the phone's clock. */
  private volatile boolean mark;

  interface Job {
    void run() throws InterruptedException;
  }

  private void background(Job job) {
    if (running) {
      log("BUSY a probe is already running");
      return;
    }
    running = true;
    new Thread(() -> {
      try {
        job.run();
      } catch (Throwable t) {
        log("FAILED " + t);
      } finally {
        running = false;
      }
    }).start();
  }

  /**
   * A player that let its session go can often be woken the way a headset
   * does it: a media-button press sent straight to that app. Logs whether the
   * session came back and how fast, then pauses it again at once.
   */
  private void wake(String pkg, boolean next, boolean quiet) throws InterruptedException {
    MediaController before = find(pkg);
    boolean had = before != null;
    String titleBefore = had ? title(before) : "";
    int key = next ? android.view.KeyEvent.KEYCODE_MEDIA_NEXT : android.view.KeyEvent.KEYCODE_MEDIA_PLAY;
    AudioManager audio = getSystemService(AudioManager.class);
    boolean metered = meter && startMeter();
    if (metered) Thread.sleep(500);
    // A quiet wake: the old song resumes for a moment, so silence the media
    // stream while it does. The meter shows whether anything still got out.
    if (quiet) audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0);
    long t0 = SystemClock.elapsedRealtime();
    for (int action : new int[] {android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP}) {
      Intent press = new Intent(Intent.ACTION_MEDIA_BUTTON);
      press.setPackage(pkg);
      press.putExtra(Intent.EXTRA_KEY_EVENT, new android.view.KeyEvent(action, key));
      sendBroadcast(press);
    }
    boolean back = waitFor(() -> {
      MediaController c = find(pkg);
      return c != null && c.getPlaybackState() != null && c.getPlaybackState().getState() == PlaybackState.STATE_PLAYING;
    }, 10_000);
    long backMs = back ? SystemClock.elapsedRealtime() - t0 : -1;
    MediaController c = find(pkg);
    if (c != null) {
      c.getTransportControls().pause();
      waitFor(() -> notPlaying(c), 3000);
    }
    long posAtPause = c == null || c.getPlaybackState() == null ? -1 : c.getPlaybackState().getPosition();
    if (quiet) {
      // Let the pause land before the room can hear the stream again.
      Thread.sleep(600);
      audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0);
    }
    String leaked = "meter=off";
    if (metered) {
      Thread.sleep(300);
      long[] span = soundBetween(t0, SystemClock.elapsedRealtime(), -5500);
      leaked = span[0] < 0 ? "leakedMs=0" : "leakedMs=" + (span[1] - span[0] + 10);
      metering = false;
    }
    log(String.format(Locale.ROOT,
        "WAKE pkg=%s key=%s quiet=%b hadSession=%b playingAgain=%b backMs=%d sessionNow=%b titleBefore=\"%s\" title=\"%s\" posAtPause=%d %s",
        pkg, next ? "next" : "play", quiet, had, back, backMs, c != null, titleBefore, c == null ? "" : title(c), posAtPause, leaked));
  }

  /**
   * How long sound written now takes to come out of whatever the phone is
   * playing through — speaker or Bluetooth. A silent track's timestamp says
   * which frame is being presented right now; the gap to what has been written
   * is the delay, which is what video players use to keep lips in sync over
   * Bluetooth. The game needs the same number to keep the countdown with the music.
   */
  private void outputLatency() throws InterruptedException {
    int rate = 48000;
    android.media.AudioTrack track = new android.media.AudioTrack.Builder()
        .setAudioAttributes(new android.media.AudioAttributes.Builder()
            .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC).build())
        .setAudioFormat(new android.media.AudioFormat.Builder()
            .setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(rate).setChannelMask(android.media.AudioFormat.CHANNEL_OUT_STEREO).build())
        .setTransferMode(android.media.AudioTrack.MODE_STREAM)
        .build();
    short[] silence = new short[rate / 50 * 2];  // 20ms, stereo
    long written = 0;
    track.play();
    java.util.List<Long> samples = new java.util.ArrayList<>();
    long end = SystemClock.elapsedRealtime() + 3000;
    android.media.AudioTimestamp ts = new android.media.AudioTimestamp();
    while (SystemClock.elapsedRealtime() < end) {
      track.write(silence, 0, silence.length);
      written += silence.length / 2;
      if (track.getTimestamp(ts)) {
        long now = System.nanoTime();
        // Frames written but not yet heard, plus time since the timestamp was taken.
        double pendingMs = (written - ts.framePosition) * 1000.0 / rate - (now - ts.nanoTime) / 1e6;
        samples.add(Math.round(pendingMs));
      }
    }
    // Writing keeps the track's own buffer full, so that much of the delay is ours, not the route's.
    long bufferMs = track.getBufferSizeInFrames() * 1000L / rate;
    track.stop();
    track.release();
    AudioManager audio = getSystemService(AudioManager.class);
    StringBuilder devices = new StringBuilder();
    for (android.media.AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
      if (d.getType() == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || d.getType() == android.media.AudioDeviceInfo.TYPE_BLE_SPEAKER
          || d.getType() == android.media.AudioDeviceInfo.TYPE_BLE_HEADSET) {
        devices.append(d.getProductName()).append(' ');
      }
    }
    java.util.Collections.sort(samples);
    long median = samples.isEmpty() ? -1 : samples.get(samples.size() / 2);
    log(String.format(Locale.ROOT, "LATENCY routeMs=%d totalMs=%d trackBufferMs=%d samples=%d bluetooth=\"%s\"",
        median - bufferMs, median, bufferMs, samples.size(), devices.toString().trim()));
  }

  /** Logs every session appearing, changing state or disappearing, to time how long paused players last. */
  private void watch(int minutes) throws InterruptedException {
    java.util.Map<String, String> last = new java.util.HashMap<>();
    long t0 = SystemClock.elapsedRealtime();
    long end = t0 + minutes * 60_000L;
    log("WATCH start minutes=" + minutes);
    while (SystemClock.elapsedRealtime() < end) {
      java.util.Map<String, String> now = new java.util.HashMap<>();
      for (MediaController c : sessions()) now.put(c.getPackageName(), stateName(c.getPlaybackState()));
      long s = (SystemClock.elapsedRealtime() - t0) / 1000;
      for (java.util.Map.Entry<String, String> e : now.entrySet()) {
        String before = last.get(e.getKey());
        if (!e.getValue().equals(before)) log("WATCH t=" + s + "s pkg=" + e.getKey() + " " + (before == null ? "appeared" : before + ">") + e.getValue());
      }
      for (String gone : last.keySet()) if (!now.containsKey(gone)) log("WATCH t=" + s + "s pkg=" + gone + " gone");
      last = now;
      Thread.sleep(2000);
    }
    log("WATCH done");
  }

  private void log(String line) {
    Log.i(TAG, line);
    ui.post(() -> out.append(line + "\n"));
    // This phone's log buffer turns over in minutes; a file keeps every run.
    try (java.io.FileWriter w = new java.io.FileWriter(new java.io.File(getFilesDir(), "probe.log"), true)) {
      w.write(line + "\n");
    } catch (java.io.IOException ignored) {
      // The screen and logcat still have it.
    }
  }

  private List<MediaController> sessions() {
    MediaSessionManager manager = getSystemService(MediaSessionManager.class);
    return manager.getActiveSessions(new ComponentName(this, ProbeListener.class));
  }

  private void listPlayers() {
    players.removeAllViews();
    try {
      List<MediaController> list = sessions();
      if (list.isEmpty()) {
        log("NO_SESSIONS open a music app or a browser tab, and play a song");
        return;
      }
      for (MediaController c : list) {
        String pkg = c.getPackageName();
        log("SESSION pkg=" + pkg + " state=" + stateName(c.getPlaybackState()) + " title=\"" + title(c) + "\"");
        Button b = new Button(this);
        b.setText("Probe " + pkg);
        b.setOnClickListener(v -> start(pkg, 3, 3000));
        players.addView(b);
      }
    } catch (SecurityException e) {
      log("NO_ACCESS grant notification access first");
    }
  }

  private void start(String pkg, int rounds, int clipMs) {
    if (running) {
      log("BUSY a probe is already running");
      return;
    }
    running = true;
    new Thread(() -> {
      try {
        probe(pkg, rounds, clipMs);
      } catch (Throwable t) {
        log("FAILED pkg=" + pkg + " " + t);
      } finally {
        running = false;
      }
    }).start();
  }

  private MediaController find(String pkg) {
    for (MediaController c : sessions()) if (c.getPackageName().equals(pkg)) return c;
    return null;
  }

  private void probe(String pkg, int rounds, int clipMs) throws InterruptedException {
    MediaController c = find(pkg);
    if (c == null) {
      log("NO_SESSION pkg=" + pkg);
      return;
    }
    AudioManager audio = getSystemService(AudioManager.class);
    PlaybackState first = c.getPlaybackState();
    long a = first == null ? 0 : first.getActions();
    log(String.format(Locale.ROOT,
        "ACTIONS pkg=%s play=%b pause=%b seek=%b next=%b prev=%b raw=%d",
        pkg,
        has(a, PlaybackState.ACTION_PLAY),
        has(a, PlaybackState.ACTION_PAUSE),
        has(a, PlaybackState.ACTION_SEEK_TO),
        has(a, PlaybackState.ACTION_SKIP_TO_NEXT),
        has(a, PlaybackState.ACTION_SKIP_TO_PREVIOUS),
        a));
    MediaController.TransportControls t = c.getTransportControls();

    // Silence first, then the beep: the recording's first sound is the marker.
    t.pause();
    waitFor(() -> notPlaying(c), 4000);
    boolean metered = meter && startMeter();
    if (metered) {
      Thread.sleep(800);
      log("METER on, silent output reads " + quietestLevel() + " mB");
    }
    if (mark) {
      Thread.sleep(1500);
      android.media.ToneGenerator beep = new android.media.ToneGenerator(AudioManager.STREAM_MUSIC, 100);
      long beepAt = System.currentTimeMillis();
      beep.startTone(android.media.ToneGenerator.TONE_PROP_BEEP, 200);
      Thread.sleep(800);
      beep.release();
      log("MARK pkg=" + pkg + " beepAt=" + beepAt);
      Thread.sleep(1200);
    }

    for (int n = 1; n <= rounds + 1; n++) {
      // The last pass is "Again": the same song from the top, without a skip.
      boolean again = n == rounds + 1;

      // Every clue starts from silence.
      t.pause();
      waitFor(() -> notPlaying(c), 4000);
      Thread.sleep(400);

      String before = title(c);
      long skipMs = -1;
      String how;
      long t1 = SystemClock.elapsedRealtime();
      long cmdAt = System.currentTimeMillis();
      if (!again) {
        // A skip lands at 0, and every player tried so far starts playing by itself.
        t.skipToNext();
        boolean changed = waitFor(() -> !same(title(c), before), 8000);
        skipMs = changed ? SystemClock.elapsedRealtime() - t1 : -1;
        how = "skip";
      } else {
        // Back to the top: seek, and if the player ignores it, "previous" restarts the song.
        t.seekTo(0);
        if (waitFor(() -> position(c.getPlaybackState()) < 400, 1500)) {
          how = "seek";
        } else {
          t.skipToPrevious();
          how = waitFor(() -> position(c.getPlaybackState()) < 400, 2500) ? "previous" : "stuck";
        }
      }
      t.play();

      // Sound has started when the player is playing and its position is moving.
      long[] firstPos = {-1};
      boolean moving = waitFor(() -> {
        PlaybackState s = c.getPlaybackState();
        if (s == null || s.getState() != PlaybackState.STATE_PLAYING) return false;
        if (firstPos[0] < 0) firstPos[0] = s.getPosition();
        return s.getPosition() != firstPos[0] || position(s) > firstPos[0] + 50;
      }, 8000);
      long startMs = moving ? SystemClock.elapsedRealtime() - t1 : -1;
      long startAt = System.currentTimeMillis();
      long posAtStart = position(c.getPlaybackState());

      boolean reached;
      long lead = 0;
      if ("meter".equals(timing) && metered) {
        // From the first real sound, stopping early by the app's tail so the room hears the clip length.
        long[] heardFrom = {-1};
        waitFor(() -> (heardFrom[0] = firstSoundSince(t1 - 100, -5500)) > 0, 8000);
        lead = tailFor(pkg);
        long stopAfter = clipMs - lead;
        reached = heardFrom[0] > 0 && waitFor(() -> SystemClock.elapsedRealtime() - heardFrom[0] >= stopAfter, clipMs + 6000);
      } else {
        // On the player's own clock, corrected per app in offset mode.
        long target = clipMs + ("offset".equals(timing) ? offsetFor(pkg) : 0);
        reached = waitFor(() -> position(c.getPlaybackState()) >= target, target + 6000);
      }
      long posAtStopCall = position(c.getPlaybackState());
      long t2 = SystemClock.elapsedRealtime();
      long pauseAt = System.currentTimeMillis();
      t.pause();
      boolean paused = waitFor(() -> notPlaying(c), 3000);
      long stopMs = paused ? SystemClock.elapsedRealtime() - t2 : -1;
      Thread.sleep(400);
      long finalPos = c.getPlaybackState() == null ? -1 : c.getPlaybackState().getPosition();

      // What actually came out of the phone, from the output meter, on this same clock.
      String heard = "meter=off";
      if (metered) {
        Thread.sleep(1200);
        long[] span = soundBetween(t1 - 300, t2 + 2500, -5500);
        if (span[0] >= 0) learnTail(pkg, span[1] - t2);
        heard = span[0] < 0
            ? "meter=silent"
            : String.format(Locale.ROOT, "timing=%s lead=%d meterSoundAfterCmdMs=%d meterVsDetectedMs=%d meterTailMs=%d meterHeardMs=%d",
                timing, lead, span[0] - t1, startMs < 0 ? -1 : span[0] - (t1 + startMs), span[1] - t2, span[1] - span[0]);
      }

      MediaMetadata md = c.getMetadata();
      log(String.format(Locale.ROOT,
          "%s pkg=%s n=%d via=%s cmdAt=%d startAt=%d pauseAt=%d skipMs=%d startMs=%d posAtStart=%d reached=%b posAtStopCall=%d stopMs=%d "
              + "finalPos=%d overshootMs=%d %s title=\"%s\" artist=\"%s\" durationMs=%d art=%b",
          again ? "AGAIN" : "ROUND", pkg, n, how, cmdAt, startAt, pauseAt, skipMs, startMs, posAtStart, reached, posAtStopCall, stopMs,
          finalPos, finalPos < 0 ? -1 : finalPos - clipMs, heard,
          title(c), text(md, MediaMetadata.METADATA_KEY_ARTIST),
          md == null ? -1 : md.getLong(MediaMetadata.METADATA_KEY_DURATION), hasArt(md)));
      Thread.sleep(700);
    }
    metering = false;
    log("DONE pkg=" + pkg);
  }

  /** Polls every 10ms; true if the condition held before the timeout. */
  private static boolean waitFor(Cond cond, long timeoutMs) throws InterruptedException {
    long end = SystemClock.elapsedRealtime() + timeoutMs;
    while (SystemClock.elapsedRealtime() < end) {
      if (cond.ok()) return true;
      Thread.sleep(10);
    }
    return cond.ok();
  }

  private static boolean has(long actions, long flag) {
    return (actions & flag) != 0;
  }

  private static boolean notPlaying(MediaController c) {
    PlaybackState s = c.getPlaybackState();
    return s == null || s.getState() != PlaybackState.STATE_PLAYING;
  }

  /** The session's position, carried forward from its last update while playing. */
  private static long position(PlaybackState s) {
    if (s == null) return -1;
    long p = s.getPosition();
    if (s.getState() == PlaybackState.STATE_PLAYING && s.getLastPositionUpdateTime() > 0) {
      p += (long) ((SystemClock.elapsedRealtime() - s.getLastPositionUpdateTime()) * s.getPlaybackSpeed());
    }
    return p;
  }

  private static String title(MediaController c) {
    return text(c.getMetadata(), MediaMetadata.METADATA_KEY_TITLE);
  }

  private static String text(MediaMetadata md, String key) {
    if (md == null) return "";
    CharSequence v = md.getText(key);
    return v == null ? "" : v.toString().replace('"', '\'');
  }

  private static boolean hasArt(MediaMetadata md) {
    if (md == null) return false;
    return md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART) != null
        || md.getBitmap(MediaMetadata.METADATA_KEY_ART) != null
        || md.getString(MediaMetadata.METADATA_KEY_ALBUM_ART_URI) != null
        || md.getString(MediaMetadata.METADATA_KEY_ART_URI) != null;
  }

  private static boolean same(String x, String y) {
    return x == null ? y == null : x.equals(y);
  }

  private static String stateName(PlaybackState s) {
    if (s == null) return "NONE";
    switch (s.getState()) {
      case PlaybackState.STATE_PLAYING: return "PLAYING";
      case PlaybackState.STATE_PAUSED: return "PAUSED";
      case PlaybackState.STATE_STOPPED: return "STOPPED";
      case PlaybackState.STATE_BUFFERING: return "BUFFERING";
      case PlaybackState.STATE_CONNECTING: return "CONNECTING";
      case PlaybackState.STATE_SKIPPING_TO_NEXT: return "SKIPPING";
      case PlaybackState.STATE_ERROR: return "ERROR";
      default: return "S" + s.getState();
    }
  }
}
