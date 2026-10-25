package com.isstiaung.introsprobe.engine;

import android.media.audiofx.Visualizer;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * What the phone is actually playing, from the output mix. Players misreport
 * their own timing — Amazon's position runs ~0.6s ahead of its sound, Spotify
 * sounds ~0.4s past its pause — so clips are timed from this instead.
 *
 * Reads the raw waveform rather than the RMS measurement: Android holds the
 * last RMS reading for up to two seconds after audio stops. Needs RECORD_AUDIO;
 * nothing is recorded or kept.
 */
public final class Meter {
  /** Above this (millibels) counts as sound; silence reads -9600. */
  public static final int SOUND_MB = -5500;

  private final List<long[]> levels = Collections.synchronizedList(new ArrayList<>());
  private final List<long[]> bursts = Collections.synchronizedList(new ArrayList<>());
  private volatile boolean running;

  /** False if the phone won't allow metering its output. */
  public boolean start() {
    try {
      Visualizer v = new Visualizer(0);
      v.setCaptureSize(Visualizer.getCaptureSizeRange()[0]);
      v.setEnabled(true);
      running = true;
      levels.clear();
      bursts.clear();
      new Thread(() -> {
        byte[] wave = new byte[v.getCaptureSize()];
        try {
          while (running) {
            v.getWaveForm(wave);
            double sum = 0;
            for (byte b : wave) {
              int d = (b & 0xff) - 128;
              sum += d * d;
            }
            double rms = Math.sqrt(sum / wave.length);
            long mb = rms < 0.5 ? -9600 : Math.round(2000 * Math.log10(rms / 128));
            long now = SystemClock.elapsedRealtime();
            levels.add(new long[] {now, mb});
            if (mb > SOUND_MB) {
              synchronized (bursts) {
                long[] last = bursts.isEmpty() ? null : bursts.get(bursts.size() - 1);
                if (last != null && now - last[1] < 250) {
                  last[1] = now;
                } else {
                  bursts.add(new long[] {now, now});
                  if (bursts.size() > 2000) bursts.remove(0);
                }
              }
            }
            // Keep the last minute; a whole game would otherwise grow without end.
            if (levels.size() > 6000) levels.subList(0, 1000).clear();
            Thread.sleep(10);
          }
        } catch (InterruptedException ignored) {
          // Stopping.
        } finally {
          v.release();
        }
      }, "meter").start();
      return true;
    } catch (Throwable t) {
      return false;
    }
  }

  public void stop() {
    running = false;
  }

  /** The first moment at or after `from` with sound, or -1. */
  public long firstSoundSince(long from) {
    synchronized (levels) {
      for (long[] s : levels) if (s[0] >= from && s[1] > SOUND_MB) return s[0];
    }
    return -1;
  }

  /**
   * The start of the first sound at or after `from` that lasts at least
   * `minMs`, or -1. A click doesn't count: a VLC replay once clicked at 1.1s
   * and only started at 3.2s, and the clue would have counted the silence.
   */
  public long firstSustainedSince(long from, long minMs) {
    synchronized (bursts) {
      for (long[] b : bursts) {
        long start = Math.max(b[0], from);
        if (b[1] >= from && b[1] - start >= minMs) return start;
      }
    }
    return -1;
  }

  /** First and last moments with sound between two times; [-1, -1] if none. */
  public long[] soundBetween(long from, long to) {
    long first = -1, last = -1;
    synchronized (levels) {
      for (long[] s : levels) {
        if (s[0] < from || s[0] > to || s[1] <= SOUND_MB) continue;
        if (first < 0) first = s[0];
        last = s[0];
      }
    }
    return new long[] {first, last};
  }

  /**
   * Each stretch of sound between two moments, as [start, end] pairs, gaps
   * under 250ms joined. Kept for the whole game, unlike the level readings
   * (about the last minute), so a long gap can be checked end to end. The
   * meter hears the whole phone, notification chimes included, so a stray
   * burst can be matched to what caused it.
   */
  public List<long[]> burstsBetween(long from, long to) {
    List<long[]> out = new ArrayList<>();
    synchronized (bursts) {
      for (long[] b : bursts) if (b[1] >= from && b[0] <= to) out.add(new long[] {Math.max(b[0], from), Math.min(b[1], to)});
    }
    return out;
  }

  /** Total time actually sounding between two moments — what the room heard, gaps and stalls left out. */
  public long soundingMsBetween(long from, long to) {
    long total = 0;
    long[] prev = null;
    synchronized (levels) {
      for (long[] s : levels) {
        if (s[0] < from || s[0] > to) continue;
        if (prev != null && prev[1] > SOUND_MB) total += s[0] - prev[0];
        prev = s;
      }
    }
    return total;
  }

  /** How long the output has been silent, as of now; 0 if it is sounding. */
  public long silentForMs() {
    long now = SystemClock.elapsedRealtime();
    synchronized (levels) {
      for (int i = levels.size() - 1; i >= 0; i--) {
        long[] s = levels.get(i);
        if (s[1] > SOUND_MB) return now - s[0];
      }
    }
    return Long.MAX_VALUE;
  }
}
