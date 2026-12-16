# The Intros Game

A party music quiz on one Android phone. Name a song from its first three
seconds for fifteen points; every extra second of clue is worth less.

The host shuffles their own playlist in any music app and hands the room the
first three seconds of a song, timed from the first note. Name it and you take
fifteen points. If nobody does, the host plays more. A wrong guess costs five
every time but never locks you out. The host taps the name of whoever got it,
and the phone keeps score. Everything runs on one phone and works offline.
Nobody else needs to install anything.

Inspired by the intros round on *Never Mind the Buzzcocks*.

| Clip | A right answer is worth |
| ---- | ----------------------- |
| 3s   | **15** |
| 5s   | **10** |
| 10s  | **7**  |
| 15s  | **5**  |
| the lot (30s) | **2** |
| a wrong answer, at any point | **−5** |

## In a game

- **The clock starts with the music, not the tap.** Music apps take a moment to
  start a song; the clue counts from the first note.
- **Give them more:** each step up the ladder plays a longer clue for fewer
  points.
- **Skip intro +5s** steps past a spoken intro or a long silence, for the same
  points.
- **The host can play too.** The answer stays covered, and **Hint** gives away
  a letter at a time.
- **Play the song** at the reveal plays the whole track for the room.
- **History** keeps every finished game: who played, the scores, and who got
  each song.

## What it needs

- An Android phone on Android 8.0 or later.
- A music app with a playlist or album queued. It has been tested with Spotify,
  Amazon Music, YouTube Music, VLC and a browser tab, on one phone. Other phones
  and apps may behave differently; [`android/HOST-APP.md`](android/HOST-APP.md)
  has what was measured.

Two permissions, asked for on first run:

- **Notification access.** This is how Android lets one app play and pause
  another. The app reads no notifications.
- **Microphone.** The app listens to the phone's own sound so each clue starts
  on its first note. It reads levels only; nothing is recorded or kept.

There is no build in an app store yet. To play, build it yourself.

## Building it

You need JDK 17 or later and the Android SDK, with platform 37.2 and build tools
37.0.0 (Android Studio installs these, or use `sdkmanager`). The Gradle wrapper
fetches everything else.

```bash
cd android
./gradlew :room:test          # the game rules
./gradlew :app:assembleDebug  # app/build/outputs/apk/debug/app-debug.apk
```

To install, turn on USB debugging on the phone, plug it in and run:

```bash
./gradlew :app:installDebug
```

## How it's built

- `android/app`: the screens (Jetpack Compose) and the service that keeps a
  game running with the screen off.
- `android/engine`: the clip engine. It drives the music app, mutes the phone
  between clues, and meters the output so a clue runs from the first note.
- `android/room`: the game rules and scoring, plain Kotlin with unit tests.
- `android/probe`: the test app used to measure the engine on real phones.

## The website

`site/` is the landing page and its waitlist: static files in `site/public`,
and a small Cloudflare Worker (`site/src/index.ts`) for the waitlist API,
stored in D1 and guarded by Turnstile and a per-address rate limit. The list
keeps an email address, which phone it is for and the date.

```bash
cd site
npm install
cp .dev.vars.example .dev.vars   # Turnstile's always-pass test secret
npm run dev                      # http://127.0.0.1:8811, with a local database
```

## History

This started in August 2026 as a web game: the host's browser played clues
through Spotify, and players could buzz in from their own phones. Spotify's
developer policy does not allow games, so in October 2026 it moved onto the
phone and now plays through whatever music app the host already uses. The web
version is in this repository's history.

## Licence

MIT, see [`LICENSE`](LICENSE). The fonts (Bungee, Space Grotesk, Space Mono)
are under the SIL Open Font License; their licences are in
`android/app/src/main/assets/licenses`.
