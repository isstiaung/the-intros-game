package com.isstiaung.introsprobe;

import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioTimestamp;
import android.media.MediaRecorder;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * A test instrument, not part of the engine: what the room actually hears,
 * through the phone's own microphone, on the same clock as the clips.
 *
 * The meter sees what the phone sends; a Bluetooth speaker adds its own delay
 * and processing after that. A laptop microphone couldn't measure it — its
 * automatic gain control rides up in every gap. This uses the UNPROCESSED
 * source where the phone offers one: no gain control, no noise suppression.
 * Levels only, kept in memory; nothing is saved.
 */
final class Ear {
  private final List<long[]> levels = Collections.synchronizedList(new ArrayList<>());
  private volatile boolean running;
  String source = "";

  @SuppressWarnings("MissingPermission")
  boolean start(android.content.Context context) {
    int rate = 16000;
    android.media.AudioManager am = context.getSystemService(android.media.AudioManager.class);
    boolean raw = "true".equals(am.getProperty(android.media.AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED));
    int src = raw ? MediaRecorder.AudioSource.UNPROCESSED : MediaRecorder.AudioSource.VOICE_RECOGNITION;
    source = raw ? "unprocessed" : "voice-recognition";
    int min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
    AudioRecord rec;
    try {
      rec = new AudioRecord(src, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, rate));
      if (rec.getState() != AudioRecord.STATE_INITIALIZED) return false;
    } catch (Throwable t) {
      return false;
    }
    running = true;
    levels.clear();
    rec.startRecording();
    new Thread(() -> {
      short[] frame = new short[rate / 100];  // 10ms
      long framesRead = 0;
      AudioTimestamp ts = new AudioTimestamp();
      try {
        while (running) {
          int n = rec.read(frame, 0, frame.length);
          if (n <= 0) continue;
          framesRead += n;
          double sum = 0;
          for (int i = 0; i < n; i++) sum += frame[i] * (double) frame[i];
          double rms = Math.sqrt(sum / n);
          long db100 = rms < 1 ? -9600 : Math.round(2000 * Math.log10(rms / 32768));
          // When these samples were actually captured, from the recorder's own
          // timestamp, on the boot clock the clips use (the monotonic clock
          // leaves out time asleep, so it drifts from it).
          long at;
          if (rec.getTimestamp(ts, AudioTimestamp.TIMEBASE_BOOTTIME) == AudioRecord.SUCCESS) {
            at = (ts.nanoTime + (long) ((framesRead - ts.framePosition) * 1e9 / rate)) / 1_000_000;
          } else {
            at = SystemClock.elapsedRealtime();
          }
          levels.add(new long[] {at, db100});
          if (levels.size() > 8000) levels.subList(0, 1000).clear();
        }
      } finally {
        rec.stop();
        rec.release();
      }
    }, "ear").start();
    return true;
  }

  void stop() {
    running = false;
  }

  /**
   * The room's view of one clue: when sound rose out of the room's own noise,
   * and when it fell back, judged against that burst's own level.
   * Returns [start, end, plateauMb, roomMb, heardMs] (heardMs: time above the
   * threshold, so a gap in the middle shows), with start -1 when nothing stood
   * clear of the room, or null with no levels to judge.
   */
  long[] burst(long from, long to) {
    List<long[]> seg = new ArrayList<>();
    List<Long> before = new ArrayList<>();
    synchronized (levels) {
      for (long[] s : levels) {
        if (s[0] >= from - 1500 && s[0] < from) before.add(s[1]);
        if (s[0] >= from && s[0] <= to) seg.add(s);
      }
    }
    if (seg.size() < 20 || before.isEmpty()) return null;
    Collections.sort(before);
    long room = before.get(before.size() / 2);
    List<Long> sorted = new ArrayList<>();
    for (long[] s : seg) sorted.add(s[1]);
    Collections.sort(sorted);
    long plateau = sorted.get(sorted.size() * 3 / 4);  // the burst's own steady level
    if (plateau - room < 1000) return new long[] {-1, -1, plateau, room, 0};  // under 10 dB over the room: nothing clear
    long threshold = Math.max(room + 600, plateau - 600);
    long start = -1, end = -1, heard = 0;
    long[] prev = null;
    for (long[] s : seg) {
      if (s[1] > threshold) {
        if (start < 0) start = s[0];
        end = s[0];
      }
      if (prev != null && prev[1] > threshold) heard += s[0] - prev[0];
      prev = s;
    }
    return new long[] {start, end, plateau, room, heard};
  }
}
