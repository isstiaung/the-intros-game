#!/usr/bin/env python3
"""
Checks the probe's own timing claims against what a microphone actually heard.

The probe trusts each player's reported state and position. This doesn't: it
takes a recording of the phone's speaker made during a run (`--ez mark true`
plays a beep first), lines the recording up with the phone's clock using that
beep, and measures for every clip when sound really started and stopped.

    python3 audio_check.py recording.wav probe.log

recording.wav: mono 16-bit PCM, e.g. ffmpeg -f avfoundation -i ":0" -ac 1 -ar 16000 out.wav
probe.log:     the probe's results file (adb shell run-as com.isstiaung.introsprobe cat files/probe.log)
"""
import re
import sys
import wave
from array import array
from math import log10, sqrt

FRAME_MS = 10


def frames_db(path):
    """Loudness of each 10ms frame, in dBFS."""
    with wave.open(path, 'rb') as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1:
            sys.exit('need mono 16-bit PCM')
        rate = w.getframerate()
        samples = array('h', w.readframes(w.getnframes()))
    step = rate * FRAME_MS // 1000
    out = []
    for i in range(0, len(samples) - step, step):
        chunk = samples[i:i + step]
        rms = sqrt(sum(s * s for s in chunk) / step) or 1
        out.append(20 * log10(rms / 32768))
    return out


def segments(db, threshold, min_gap_ms=350):
    """Runs of sound above the threshold, merging gaps shorter than min_gap_ms."""
    runs, start, quiet = [], None, 0
    for i, v in enumerate(db):
        if v > threshold:
            if start is None:
                start = i
            quiet = 0
        elif start is not None:
            quiet += 1
            if quiet * FRAME_MS >= min_gap_ms:
                runs.append((start * FRAME_MS, (i - quiet + 1) * FRAME_MS))
                start, quiet = None, 0
    if start is not None:
        runs.append((start * FRAME_MS, len(db) * FRAME_MS))
    return runs


def main(wav, log):
    db = frames_db(wav)
    floor = sorted(db)[len(db) // 5]
    threshold = floor + 15
    runs = segments(db, threshold)
    print(f'noise floor {floor:.1f} dBFS, threshold {threshold:.1f} dBFS, {len(runs)} sound runs')

    text = open(log, encoding='utf-8').read()
    mark = re.findall(r'MARK pkg=(\S+) beepAt=(\d+)', text)
    if not mark:
        sys.exit('no MARK line: run the probe with --ez mark true')
    pkg, beep_at = mark[-1][0], int(mark[-1][1])
    # The beep is the first short sound in the recording.
    beep = next(((s, e) for s, e in runs if e - s < 600), None)
    if not beep:
        sys.exit('could not find the beep in the recording')
    offset = beep_at - beep[0]  # phone epoch ms = recording ms + offset
    print(f'beep heard at {beep[0]} ms into the recording; aligning {pkg}')

    rounds = re.findall(
        r'(ROUND|AGAIN) pkg=' + re.escape(pkg) + r' n=(\d+) via=(\S+) cmdAt=(\d+) startAt=(\d+) pauseAt=(\d+)'
        r'.*?posAtStart=(-?\d+).*?finalPos=(-?\d+)', text)
    print(f'{"pass":<8}{"sound after cmd":>16}{"sound after detect":>20}{"sound after pause":>19}{"heard":>9}{"player said":>13}')
    for kind, n, via, cmd, start, pause, pos_start, final in rounds[-4:]:
        cmd_r, start_r, pause_r = int(cmd) - offset, int(start) - offset, int(pause) - offset
        # The run of sound that spans this clip's pause.
        run = next(((s, e) for s, e in runs if s < pause_r + 200 and e > pause_r - 200 and e - s > 600), None)
        if not run:
            print(f'{kind} {n:<3} no sound found around the pause')
            continue
        s, e = run
        print(f'{kind + " " + n:<8}{s - cmd_r:>13} ms{s - start_r:>17} ms{e - pause_r:>16} ms'
              f'{(e - s) / 1000:>8.2f}s{(int(final) - max(0, int(pos_start))) / 1000 + max(0, int(pos_start)) / 1000:>12.2f}s')
    print('sound after detect: negative means sound began before the probe saw the player move.')
    print('sound after pause: how long the phone kept sounding after the pause was sent.')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
