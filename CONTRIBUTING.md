# Contributing

Pull requests are welcome: fixes, support for more phones and music apps, and
features that fit a game played around one phone.

For anything bigger than a fix, open an issue first and say what you want to
change. It saves you building something that doesn't fit.

## Getting it running

[Building it](README.md#building-it) in the README covers the tools. Then:

```bash
cd android
./gradlew :room:test          # the rules and scoring; must pass
./gradlew :app:installDebug   # onto a phone with USB debugging on
```

## What a pull request needs

- **The room tests pass.** A change to the rules, scoring or title cleaning
  comes with a test in `android/room/src/test`.
- **It was tried on a real phone, with a real music app.** The emulator can't
  show whether clues start on the first note. Say in the pull request which
  phone, Android version and music app you used, and whether it was the
  phone's speaker or Bluetooth.
- **Comments say why, not what.** Most of the engine's odd-looking code is
  there because a particular player or phone misbehaved; say which.

## Ground rules

- **The music comes from the host's own music app.** No downloading,
  recording, caching or bundling songs, and no music services' developer APIs:
  Spotify's developer policy, for one, doesn't allow games.
- **The app stays offline.** It has no internet permission, and keeps none:
  no analytics, no accounts, no network calls.
- **One phone.** Everything runs on the host's phone; nobody else installs
  anything.
- **Shared code runs on Android's regex engine, not just the JVM's.** The room
  tests run on your computer's JVM, but the app runs on Android's ICU, which
  rejects some JVM-only regex flags such as `(?U)`. Spell out `\s`, `\d` and
  `\b` rather than relying on those flags.

## Bugs

Use the bug report form. The phone, Android version and music app matter more
than anything else, because the clip engine behaves differently across them.

## Licence

By contributing, you agree your work is released under the
[MIT licence](LICENSE), like the rest of the project.
