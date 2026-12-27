# The Intros Game

A party music quiz on one Android phone. Name a song from its first three
seconds for fifteen points; every extra second of clue is worth less.

The host shuffles their own playlist in any music app and hands the room the
first three seconds of a song, timed from the first note. Name it and you take
fifteen points. If nobody does, the host plays more. A wrong guess costs five
every time but never locks you out. The host taps the name of whoever got it,
and the phone keeps score. Everything runs on one phone and works offline.
Nobody else needs to install anything.

https://github.com/user-attachments/assets/dd1c654d-1f3e-453e-b291-5b39fdfaa49f

*A round from the first clue to the scores, in 37 seconds. The video has no
sound; the words are on screen.*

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
- **Undo** takes back a tap on the wrong name, or a wrong guess that wasn't, and
  goes back to the clue.
- **Latecomers** can be added mid-game. They start on nothing.
- **Awards** at the end, for the fastest ear, the longest run, the most wrong
  guesses and more, with a picture of the result to share.
- **History** keeps every finished game: who played, the scores, and who got
  each song.

## What it needs

- An Android phone on Android 8.0 or later.
- A music app with a playlist or album queued. It has been tested with Spotify,
  Amazon Music, YouTube Music, VLC and a browser tab, on one phone. Other phones
  and apps may behave differently; [`android/HOST-APP.md`](android/HOST-APP.md)
  has what was measured.

The first screen walks the host through four settings, and says why each is
needed:

- **Notification access.** This is how Android lets one app play and pause
  another. The app reads no notifications.
- **Microphone.** The app listens to the phone's own sound so each clue starts
  on its first note. It reads levels only; nothing is recorded or kept.
- **Media on the lock screen**, turned off, so a glance at the phone doesn't
  give the song away.
- **Notifications**, so a game keeps running with the screen off.

## Download

Get the latest APK from [Releases](https://github.com/isstiaung/the-intros-game/releases/latest).
It isn't in the Play Store, so Android asks whether your browser may install
apps, and may warn that it doesn't know the developer.

Every release is signed with the same key. Its certificate's SHA-256 is

```
8F:45:C9:30:CC:C7:D5:E1:6B:CF:B6:33:55:B2:EC:DD:9D:B3:2B:F5:31:FF:4B:EB:73:86:54:8C:5D:E8:BF:6F
```

and `apksigner verify --print-certs the-intros-game.apk` shows it.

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

## Releasing

Releases are signed with a key kept outside the repo. The build reads
`~/.config/the-intros-game/keystore.properties` (or the file named by
`INTROS_SIGNING`), with `storeFile`, `storePassword`, `keyAlias` and
`keyPassword`. Without it, a release build is unsigned.

1. Raise `versionCode` and `versionName` in `android/app/build.gradle.kts`.
2. Build it: `cd android && ./gradlew :app:assembleRelease`.
3. Publish it under a fixed name, so the website's download link always gets
   the latest:

```bash
cp app/build/outputs/apk/release/app-release.apk /tmp/the-intros-game.apk
gh release create v0.3 /tmp/the-intros-game.apk --title "0.3" --notes "What changed"
```

## The website

`site/` is the landing page, as static files in `site/public`, served by
Cloudflare Workers. To run it locally:

```bash
cd site
npm install
npm run dev      # http://127.0.0.1:8811
```

It is deployed by hand with Wrangler, logged in to the Cloudflare account
that owns the Worker: `cd site && npx wrangler deploy`.

## History

This started in August 2026 as a web game: the host's browser played clues
through Spotify, and players could buzz in from their own phones. Spotify's
developer policy does not allow games, so in October 2026 it moved onto the
phone and now plays through whatever music app the host already uses. The web
version is in this repository's history.

## Contributing

Pull requests are welcome; [CONTRIBUTING.md](CONTRIBUTING.md) says what they
need. Found a bug? Use the bug report form under Issues; the phone, Android
version and music app matter most.

## Licence

MIT, see [`LICENSE`](LICENSE). The fonts (Bungee, Space Grotesk, Space Mono)
are under the SIL Open Font License; their licences are in
`android/app/src/main/assets/licenses`.
