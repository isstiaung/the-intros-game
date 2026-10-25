# Intros Probe

A throwaway test app, never shipped. It answers one question before the real
Android host app gets built: **can an app drive another music app on the same
phone precisely enough for three-second intros?**

It controls whatever is playing through Android's standard media controls (the
ones a smartwatch or car stereo uses), so it works with any music app — no
Spotify or Apple developer account involved. For a chosen app it runs the
game's own sequence a few times — skip, wait for the song to start, stop at
three seconds, and once more from the top ("Again") — and logs how long each
step took, where the song stopped, and the title, artist and artwork the app
reports.

What it found, and what the host app will need, is written up in
[`../HOST-APP.md`](../HOST-APP.md).

## Running it on a friend's phone

1. Send them `build/intros-probe.apk` (build it first, below). On their phone
   they open it and allow installing from that source when asked.
2. Open **Intros Probe** → **Grant notification access** → turn it on for
   Intros Probe. (That is what lets one app see and control another's player.)
3. Open the music app, start a playlist they don't mind skipping through, and
   pause it. YouTube Music needs Premium: the free version stops when it isn't
   on screen.
4. Back in Intros Probe, turn **Measure real sound** on and allow audio access.
   It meters what the phone actually plays — it records nothing — and it is
   what caught Amazon Music reporting clips 0.6s longer than they really were.
5. Tap **Find what's playing**, then **Probe** next to the music app. It plays
   four short snippets over about thirty seconds.
6. Tap **Share results** and send the text back.

## Reading a result line

| Field | Meaning |
| --- | --- |
| `skipMs` | how long "next track" took to land |
| `startMs` | from the command until the player's position started moving |
| `finalPos` / `overshootMs` | where the player *says* it stopped, against the 3000ms target |
| `meterHeardMs` | how long sound **actually** came out — the number that matters |
| `meterVsDetectedMs` | real sound start minus when the player's position started moving |
| `meterTailMs` | how long sound continued after the pause was sent |
| `via` | on the `AGAIN` line: `seek` (back to 0 worked), `previous` (needed the fallback) or `stuck` |

Measured on a Nothing phone (Android 16), October 2026: Spotify is heard for
3.33–3.41s per "3s" clip (sound continues ~0.39s after pause); Amazon Music for
2.29–2.61s (its position runs ~0.6s ahead of its sound). Both are steady enough
to correct for. Browser tabs drop their player once paused in the background.

## Building and driving it from a computer

Needs the Android SDK (`ANDROID_HOME`) and a JDK — no Gradle or Android Studio.

```bash
./build.sh
adb install -r build/intros-probe.apk
adb shell cmd notification allow_listener com.isstiaung.introsprobe/com.isstiaung.introsprobe.ProbeListener
adb shell pm grant com.isstiaung.introsprobe android.permission.RECORD_AUDIO

# Probe one app; results land in a file on the phone.
adb shell am start -n com.isstiaung.introsprobe/.MainActivity --es pkg com.spotify.music --ei rounds 3 --ez meter true
adb shell run-as com.isstiaung.introsprobe cat files/probe.log

# Other tests: wake a player that dropped its session; watch how long paused players last.
adb shell am start -n com.isstiaung.introsprobe/.MainActivity --es wake com.spotify.music --es key play
adb shell am start -n com.isstiaung.introsprobe/.MainActivity --ei watch 10

# A whole game through the clip engine (engine/), as the host app will run it.
# Extras: control mute|pause, preload, rounds, reveal (ms), clip (ms),
# interruptRound, repeat 0|1|2 (sets the player's repeat first), ear (times the
# room through the phone's own microphone; steady test tones only, not real
# music), tend false (to test a lost session), --el nudgeAfterMs / renewMs
# (shorter, for a test).
adb shell am start -n com.isstiaung.introsprobe/.MainActivity --es game org.videolan.vlc --ei rounds 4 --ez ear true

# Set-up and clean-up: set one player going, pause one player, set the music volume.
# (`cmd media_session dispatch pause` goes to whichever app last had the media
# buttons, not necessarily the one playing.)
adb shell am start -n com.isstiaung.introsprobe/.MainActivity --es resume com.brave.browser
adb shell am start -n com.isstiaung.introsprobe/.MainActivity --es pause org.videolan.vlc
adb shell am start -n com.isstiaung.introsprobe/.MainActivity --ei musicVolume 7

# Reinstall with a force-stop first. Otherwise Android can re-open the probe
# with the last command it was launched with, and replay an old test.
adb shell am force-stop com.isstiaung.introsprobe && adb install -r build/intros-probe.apk
```

Game results, same phone, 25 October 2026. `SOUNDING` is how long the phone
actually played each "3s" clue:

| Case | Result |
| --- | --- |
| VLC, Spotify, Amazon, Brave on the phone speaker | 2.99–3.05s |
| The same on a Bluetooth speaker | 2.88–3.20s; the room heard the same within ~0.1s on test tones |
| Network stall mid-clue (throttled stream into VLC) | the clock holds; 2.8–3.3s of sound either side of the gap |
| Same stall, next song pre-loaded during the reveal | no stall reaches the clue at all |
| Another app takes the audio for 2.5s mid-clue | the player pauses and resumes; the clock holds; 3.2s heard |
| Screen off mid-game | unchanged, 3.00–3.05s |
| Player on repeat comes back round | repeats skipped; then `all-played` |
| Last song with repeat off | `playlist-ended` |
| Probe killed while holding the mute | next launch pauses the player, then unmutes |
| Bluetooth speaker disconnected or reconnected | between clues the engine adapts; mid-clue the clue stops for an Again |
| Phone rings mid-clue | `interrupted:call` within ~0.35s, before it's answered |
| Volume pressed between clues | apps: nothing heard (the song waits paused); a browser: 0.06–0.11s before the guard re-mutes |
| Airplane mode, downloaded Spotify album | 3.05–3.16s |

VLC reports "paused", not "buffering", while it waits on the network, so a
pause the engine didn't ask for holds the clock for up to 5s before it counts
as an interruption. Amazon played no ad across six skips; the ads seen so far
came during ordinary listening, so the ad-break path is still untested in a game.

Package names: Spotify `com.spotify.music`, Amazon Music `com.amazon.mp3`,
YouTube Music `com.google.android.apps.youtube.music`, Apple Music
`com.apple.android.music`.

`tools/stall_server.py` serves the test tracks over HTTP, with a stall
partway into each, for the network tests (open its `stall.m3u` in VLC).

`tools/audio_check.py` lines a microphone recording up with a run (`--ez mark
true` beeps first). In practice a laptop microphone heard the phone too faintly
to be useful; the on-phone meter replaced it.
