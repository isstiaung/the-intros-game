# The host app: design notes

An Android app for the host. It plays each clue through the music app already
on the phone — Spotify, Amazon Music, YouTube Music, VLC, a browser tab — and
runs the room alongside the existing web app, which players keep using as now.

Everything below was measured with the probe in [`probe/`](probe/), on a
Nothing phone (Android 16) with its own speaker and a Bose Bluetooth speaker,
in October 2026. The probe's `engine/` package is the clip engine the host app
will use.

## How a clue is played

- **Control:** the app reads and drives other apps' media sessions
  (`MediaSessionManager`), which needs notification-listener access. Every
  music app and browser tab tried so far exposes one.
- **Timing comes from the phone's real output, not the player.** Players
  misreport: Amazon's position runs ~0.6s ahead of its sound, and Spotify keeps
  sounding ~0.4s after a pause. The engine meters the output mix (`Visualizer`
  on session 0, which needs `RECORD_AUDIO`). It reads levels only; nothing is
  recorded or kept.
- **The gate**, i.e. what lets the room hear the player:
  - **Mute** (the phone's media volume): used on the phone speaker, and for
    browsers everywhere. The player never stops, so a browser tab keeps its
    player; a paused tab loses it within a minute and can't be brought back.
  - **Pause** (the player's own pause): used for apps on Bluetooth.
- **A clue counts from the first note, and only while sound is playing.** A
  slow start, a silent lead-in or a network stall costs the room nothing. The
  gate shuts early by a "tail" learned per app, route and gate, to allow for
  the sound that follows a stop.
- **The next song is cued during the reveal:** skipped to, parked at 0:00 and
  checked quiet on the meter. The tap then plays at once, and a slow network
  never delays the round.

Measured clue lengths for a "3s" clue:

| Route | Clue length |
| --- | --- |
| Phone speaker, mute (VLC, Spotify, Amazon, Brave) | 2.99–3.05s |
| Bluetooth, pause (VLC, Spotify, Amazon) | 2.73–3.30s |
| Bluetooth, mute (Brave, VLC) | 2.99–3.29s |

A microphone in the room heard the same within ~0.1s. Sound usually arrives
0.1–0.9s after the tap, depending on the player; Amazon now and then took up to
3s. The clue still counts from the first note.

## What the engine reports, and what the host should see

| Report | Meaning | The host app |
| --- | --- | --- |
| `ad-break` | An ad came up while cueing | Lets it play aloud as an ad break; the clue follows. Ads are never muted or skipped |
| `playlist-ended` | Last song, with repeat off | Ask for another playlist |
| `all-played` | The player came back round on repeat | Same; every song has been heard |
| `no-skips-left` | The player stopped offering skip: a free plan's limit | Explain; suggest a paid plan |
| `unplayable` | A song wouldn't play | Skipped automatically |
| `player-gone` | The player's session vanished and couldn't be woken | Ask the host to open the app and press play |
| `cue-lost` | Something moved the player off the cued song | Cue again; the answer has changed |
| `interrupted:call` | A phone call | End the clue; offer Again |
| `interrupted:player-paused` | The player stayed paused over 5s mid-clue | Same |
| stalls in a clue | The clock held through buffering | Nothing; the clue was still full length |

The song after an ad is skipped, because the player starts it out loud before
the gate can close. Songs already played in a game are skipped too, so a
playlist on repeat never repeats a clue.

## Long breaks

Some players drop their session after sitting paused: Spotify did after ~9
minutes once, and lasted 35 minutes another time. VLC's session went away
after a while too. While the room is between clues, the host app calls
`tend()` every half-minute:

- **Pause mode:** after 4 minutes it nudges the player, playing a moment with
  the phone muted, so the player counts as in use again.
- **Mute mode:** it keeps the silently running song near 0:00 instead of
  letting it play out and move on.
- **Lost session:** it presses the app's play button with the phone muted, then
  picks up the new session and parks the song again. Spotify answers this; VLC
  doesn't.

## Before the party (for the host)

- **Download the playlist** for offline play, if the venue's Wi-Fi is doubtful.
  It removes stalls and slow starts at the source.
- **A paid plan works best.** On a free plan ads play out as ad breaks, and a
  skip limit can stop the game: the game skips once per round, and Spotify
  Free on a phone allows about six skips an hour.
- **Repeat-all is fine; repeat-one is not.**
- **Let the music app and the host app run in the background**, i.e. no
  battery restrictions on either.
- **A browser tab must be left playing.** Don't pause it before the game.
- **Connect the Bluetooth speaker before starting.**
- **Keep the phone on charge.** The screen can lock; the game carries on.

## Android requirements

- Notification-listener access, granted by the user in Settings, to see and
  drive other apps' media.
- `RECORD_AUDIO`, for the output meter. Ask with an explanation: it listens to
  the phone's own output and records nothing. Without it, timing falls back to
  per-app offsets, which are rougher (Amazon's ran 3.10–3.45s).
- `MODIFY_AUDIO_SETTINGS`, for the mute.
- A foreground service and a partial wake lock, so a locked phone keeps
  counting. The probe's lock times out after an hour; the app must renew it.
- `<queries>` for launchable apps. Without it, Android 11+ hides other apps'
  names, and Amazon's ads are recognised partly by carrying the app's name.
- **Crash safety:** the mute is written down before it's taken. A run that dies
  holding it is cleaned up on the next launch: pause the player first, then
  unmute.

## Joining the web app (phase 3)

- **The host page stays the web app's.** The host app either embeds it (a
  WebView with a bridge to the engine) or speaks the room protocol itself. In
  both cases the engine stands in for the Spotify player on the host page.
- **`clipStarted`** goes out at the first metered sound. The on-screen countdown
  is then delayed by the route's latency (~0.1s on the phone speaker, ~0.3s on
  Bluetooth), so the ring runs with the music rather than ahead of it.
- **Answers come from the player's session:** title and artist. They need the
  web app's title clean-up, since players add "(From …)", "[Explicit]" and
  "- Single Version".
- **Every rung of the ladder** (3, 5, 10, 15, 30s), Again, and *Play the song*
  at the reveal map straight onto the engine.
- **Picking the music is the open question.** The host app can't search a
  catalogue. It moves through whatever the host's player has queued. Options:
  - The host picks a playlist in their own app before each genre.
  - The web app's browse offers a playlist link the host app opens in the
    player.

  The genre, decade and language browse would need rethinking either way.

## Open questions

- **Foreground service type for Google Play.** The probe declares
  `mediaPlayback`, but the app never plays media itself. Settle this before a
  Play submission; testing goes out by Firebase App Distribution or sideloading.
- **iOS.** iOS doesn't let one app drive another's playback or meter the
  phone's output, so this design can't run there. An Apple Music–only host
  through MusicKit is possible (quiz apps on the App Store use it for
  subscribers), but Apple's terms are unclear on games. MusicKit on the web
  was checked in September 2026: it would let the web app itself play Apple
  Music for a host with a subscription, on an Apple Developer account. Both
  routes need a word with Apple before anything is built on them.
- **Apple Music on Android** should behave like any other media app.
  Untested.
- **Still to test:** Bluetooth speaker dropping out or reconnecting mid-game;
  first notes after the Bluetooth link sleeps; a phone call mid-clue; Spotify
  Free; YouTube Music Premium; Samsung and Xiaomi phones, whose battery savers
  and audio stacks are the likeliest to differ.
