# The Intros Game

A party music quiz, in the spirit of the intros round on *Never Mind the Buzzcocks*.
The host plays the opening seconds of a song, the room shouts at each other, and
the app keeps score.

Three seconds is the opening bid, counted from the very first note. Nobody gets
it, the host hands out more — and the prize shrinks as the clue grows.

| Clip | A right answer is worth |
| ---- | ----------------------- |
| 3s   | **15** |
| 5s   | **10** |
| 10s  | **7**  |
| 15s  | **5**  |
| the lot (30s) | **2** |
| a wrong answer, at any point | **−5** |

A wrong answer costs 5 every time, but shuts nobody out: guess wrong twice, then
get it on the third go, and you still take the song. Each player's misses show
on their score tab for the rest of the song. In One Phone mode a second −5 on
the same name within about a second is taken as a double-tap and ignored.

The clock starts with the music, not with the tap. Spotify takes a moment to
start a song, and the countdown — and the buzzers — wait for the first note.

**Again** replays the current clue from the top without moving up the ladder —
same length, same points. Useful when the room was still talking over the first
play.

The rungs ahead are tappable: skip a stalled round straight from three seconds
to ten without walking through every step. Forward only — dropping back would
raise the prize after the room had already heard more of the song.

**Stop** in the header gets you out of a game in progress, three ways: *different
music* keeps everyone's scores and returns to the genres, *finish and show
scores* crowns whoever is ahead, and *back to the lobby* wipes the scores and
starts the night over. It sits away from the game controls and asks first,
because ending a party game by mis-tap would be miserable.

Guessing happens out loud, not in the app. In the modes with phones, the buzzer
only settles *who got in first* — the answer is still shouted across the room.

The host can play too. The answer stays covered, and **Hint** gives away only
as much as they ask for: the title as blanks, then a letter at a time (the start
of each word first), then the artist, then everything. Checking a shouted guess
usually needs the shape and a letter or two, not the whole title, so the round
isn't spent the moment they look. Each new song covers it again.

At the reveal, **Play the song** plays the whole track for the room — nobody
guessing it is no reason not to hear it. Moving on silences it.

## Two ways to play

The host switches between these at any time, mid-game, without losing scores or
players — in the lobby, or with the switch beside the scores once the game is
going. **Only the host needs Spotify** — in both modes the music comes out of
their device, so one Premium account covers the whole room and players never
sign into anything.

| Mode | Who's where | Phones | Sound |
| ---- | ----------- | ------ | ----- |
| **One Phone** | All in one room | Host's only | Host's device |
| **Buzzers In** | All in one room | Everyone | Host's device |

- **One Phone** — you type in everyone's names, pick the genre yourself, and tap a
  name to award or dock. Nobody else needs to open anything.
- **Buzzers In** — everyone joins with the room code, votes on the genre, and buzzes.

Names added in One Phone mode stay claimable: when someone joins later they can
tap "I'm Dave" and inherit that score — or just join as "Dave", which takes the
seat directly. Each phone gets one claim, and only from a fresh seat with no
points, so nobody can hop from name to name collecting scores. A name someone in
the room already has is turned away, and the phone asks for another.

## Picking the music

The host nominates four genres, the room votes, and the tally is shown — but the
host has the veto and can overrule it, which is the point of the format. In One
Phone mode there's no vote; the host just picks.

Picking is a browse rather than a fixed list. Four axes — **genre, artist,
decade, language** — each narrow to a subject, and the subject then offers a
shuffle alongside real Spotify playlists:

| Axis | Shuffle comes from | Playlists |
| ---- | ------------------ | --------- |
| Genre | the curated seed acts' best-known songs | yes |
| Artist | that act's top tracks, topped up by popularity | yes |
| Decade | Spotify's `year:` search filter | yes |
| Language | — | yes |

Languages are a curated list, not a fetch: Spotify has no language taxonomy or
endpoint, artist genre tags carry language-ish values inconsistently, and the
genre-seed endpoint is deprecated for new apps. Decades get a real shuffle
because `year:1980-1989` is a supported search filter.

Decades can be crossed with a genre or a language — 1980s Punjabi, 1990s hip hop
— since that is the axis people actually want to combine. Playlist results page
twelve at a time with **Show more**.

A search box sits at every level as the way out when the taxonomy hasn't got
what somebody wants.

The host also sets **how many songs**: 5 to 50, default 20. Fifty is the ceiling
because that is what the thinnest source can supply — a decade or artist search
returns fifty at most — and if a source yields fewer than asked, the game simply
runs shorter rather than pretending.

Choosing grows a **Start** row inside the chosen card, so the thing you tapped is
the thing that carries you forward.

Genres are built from curated seed artists rather than a raw genre search,
because a party game needs songs people can actually name in three seconds.
*Film & TV Themes* is seeded by named piece instead, since a composer's catalogue
is mostly unnamed score cues.

## Where the audio comes from

Spotify, through the **Web Playback SDK** running on the host's device. Each clip
starts at `position_ms: 0`, so what the room hears really is the opening of the
track rather than an arbitrary excerpt — which is the entire premise of the game.

Only the host logs in, and they need **Spotify Premium**: the SDK refuses to
stream to a Free account. That is Spotify's licensing rule, not a setting.
Players need nothing at all.

The countdown is timed against **real audio, not the play request**, and never
runs backwards: our estimate of the server's clock can drift a few hundred
milliseconds, so the clock also floors itself at the time since the state
arrived. Without that floor a drift the wrong way froze the countdown at full
until real time caught up — most of a three-second clue. The floor is stamped
once per clip, not once per broadcast: a phone reconnecting mid-clue must not
make everyone's countdown step backwards.

The host's browser reports when a clip runs out, and a backgrounded tab reports
nothing — animation frames stop, a timer still fires, so the host's own device
goes quiet on a timer as well. The room also knows the limit and refuses a buzz
on a clue that has run out, closing the window itself.

### When a clip is silent

Playback runs in the host's browser and never touches the server, so a clip
could once show as playing while nothing came out, and leave no trace. Every
way that happens is now caught and named on the host's screen with **Try
again** and **Skip this song**:

- Spotify refuses the play (device dropped, song restricted, session expired)
- Spotify accepts it but no sound starts within four seconds
- the SDK reports a playback error, or the browser blocks autoplay
- Spotify drops the browser as a device, which also triggers a reconnect

Two causes are prevented outright. Queues skip tracks Spotify marks unplayable
in the host's country, local files and podcast episodes — all of which used to
reach the player and play nothing. And the SDK's audio is unlocked inside the
Play click, because browsers with autoplay rules only allow sound from a real
tap and the play request itself travels through Spotify's servers.

Each failure is also reported to the room and written to the Worker's log as a
`"at":"playback"` line — reason, status, track, device state, tab visibility
and browser family, nothing identifying — so the next one can be investigated
with `wrangler tail` or Workers Observability instead of guessed at. Asking
Spotify to play and hearing sound are different moments — a round trip plus
buffering — and at a three-second clue that gap is a sizeable slice of the clue
spent in silence. The host waits for Spotify to report playback, then the server
re-stamps the shared clock, so the countdown everyone sees matches what the room
can hear.

### The development-mode ceiling

A new Spotify app sits in Development Mode: **five allowlisted accounts**, added
under User Management, plus the app owner who is exempt. Only the host ever logs
in, so a single party is unaffected — players sign into nothing and a room holds
as many of them as you like.

What it does cap is **how many people can host**. Roughly six, and that is a
hard ceiling: since 15 May 2025 Spotify grants Extended Quota Mode only to
organisations, requiring a registered business, a launched service, **250k
monthly active users** and commercial viability. A hobby party game does not
qualify, and there is no route that makes it qualify.

> **`/setup` is switched off for now.** It answers 404 and nothing links to it;
> the page's code is kept for when it comes back. Hosts on a browser that already
> saved their own client ID keep using it. What follows describes the page as built.

**`/setup` is how anyone gets past that.** A host points the app at their own
Spotify app and the allowlist becomes theirs rather than the deployment
owner's, since everyone is the exempt owner of their own app. It is two taps
here and one form there: the first button copies the redirect URI and opens
Spotify's create-app form in a new tab, and the form is mirrored field by
field in Spotify's own order — name, description, website, redirect URI,
which SDKs to tick, the terms box — with a copy button beside every value, so
the host types nothing but pastes (Spotify's form cannot be prefilled from a
URL: its defaults are hard-coded in the page bundle, verified). Once the app
exists the host pastes
the address bar of its page back — the client ID is in the URL, so nobody
hunts for a field — and the same button saves it and starts the Spotify login.
The ID lives in their browser and never reaches the server, and the redirect
URI is built from the current origin, so a fork shows its own.

A host who logs in through the site's app without a seat is told so and sent
to `/setup`. Spotify lets an unlisted account through the consent screen and
only refuses the first API call, which used to read as an expired session.

The page also offers a `/setup?client=…` link for the host's other devices; it
fills the box rather than saving, so nothing switches app without a tap.

Self-hosting is the other route: set `NEXT_PUBLIC_SPOTIFY_CLIENT_ID` and every
host on that deployment is covered without touching `/setup`. A host's own ID
always wins over the deployment's.

Nothing is stored. The queue is built in the host's browser with their own
token, lives in the room for one game, and dies with it. No access token ever
reaches the server, and no catalogue is ever written to disk — Spotify's
developer terms prohibit creating databases of their content or holding it
indefinitely, and this design has nothing to hold.

**Why not preview clips?** Apple and Deezer both publish keyless 30-second
previews, which would let anyone play without an account. Apple's terms licence
those previews "only to promote store content and not for entertainment
purposes", which a party quiz plainly is. Deezer's terms do allow it, but Deezer
is not available in India. Spotify is the one route that is both available and
squarely within its own terms.

## How it's built

- **Next.js 16** (App Router) on **Cloudflare Workers**, via `@opennextjs/cloudflare`
- One **Durable Object per room code** — the ephemeral shared state and the
  WebSocket hub. No database; a room evicts itself after six to seven idle hours
- **localStorage** holds player identity and the Spotify link, so a refresh, a
  new tab or a locked phone all pick up where they left off. The link expires on
  disuse — six months untouched — rather than on age, so hosting every few weeks
  never costs a re-login while a forgotten browser still lets go. **Unlink** on
  the host screen ends it immediately, which serves the borrowed-laptop case
  better than making every host log in again each session
- `worker/index.ts` routes `/ws/<CODE>` to the room and hands everything else to Next
- **Rooms exist only once opened through the room API**, which is the only
  caller of the room's `/create`. Connecting to a code directly and claiming
  the host's seat used to work, so a bot could squat codes; now anyone reaching
  a code nobody opened is turned away, a socket saying hello twice
  keeps its one seat, a player the host removes is disconnected and cannot come
  back as that seat, and expiry clears memory as well as storage so a forgotten
  tab cannot resurrect the room. Guests may send exactly five message types;
  the room checks that once, before any handler
- **Opening a room, looking a code up and joining one are budgeted per
  address** with Workers rate-limit bindings, checked in `worker/index.ts`
  ahead of Next: thirty rooms, sixty lookups and 240 joins a minute, with IPv6
  counted per /64 so one connection can't rotate through its own addresses. A
  party never comes near any of them — the join budget is generous because a
  whole room on one wifi shares an address. Scanning the 810k codes for live
  rooms takes days per address, and the most a bot can squat is thirty codes a
  minute for the six hours until they expire. Inside a room, each socket has a
  message budget, a message that changes nothing is neither saved nor
  broadcast, and a full room makes space by dropping its longest-empty seat
  that has nothing riding on it.
  The binding is accepted on the Workers Free plan and is deliberately
  permissive — Cloudflare counts per machine and syncs lazily, so a slow
  sequential probe may never trip it while a burst does (measured on the live
  site: 400 parallel lookups, 248 refused within two seconds)
- **Taps are idempotent where a double-tap would cost the room something**:
  one winner per song, a second −5 on the same name within about a second
  ignored, and Next and Give-them-more carry the round they are leaving so a
  second tap cannot skip a song unheard

```
worker/room.ts        the game: state machine, scoring, redaction, WS fan-out
worker/index.ts       routes /ws/* to the Durable Object, else Next.js
src/game/             rules, ladder, phases, wire protocol, genre catalogue
src/lib/spotify.ts    PKCE login, token refresh, catalogue search, playback
src/lib/useSpotify.ts the Web Playback SDK device, and the clip-driven player
src/lib/useRoom.ts    socket, identity, NTP-style clock sync
src/lib/useClip.ts    the shared clip clock
src/app/host/[code]/  the host surface
src/app/play/[code]/  the phone surface
```

The answer is withheld server-side: players receive no track metadata at all
until the reveal, so it cannot be read out of the socket traffic.

**Seats can't be forged.** Every view lists every player's id — the scoreboard
needs them — so an id is treated as public and proves nothing. When a device
takes a seat the server hands that socket alone a secret, stored per room, and
resuming the seat (the host's included) requires it. The secret never appears
in any view. Before this, a guest could read the host's id off their own screen,
reconnect as the host, end the game and see every answer in advance, or step into
another guest's seat and score. Claiming a One Phone roster name also moves the
phone's secret and socket onto that seat; it used to leave the phone pointing at
a deleted player, so its buzzes scored for nobody.

## Branding and SEO

The mark is the record with its clock arc — `src/app/icon.svg`, with a
multi-size `favicon.ico`, a 180px `apple-icon.png` and a 1200×630
`opengraph-image.png` beside it. Regenerate them from the SVG if the palette
ever moves.

Metadata lives in `src/app/layout.tsx`, with `manifest.ts`, `robots.ts` and
`sitemap.ts` alongside. Room URLs carry `noindex, nofollow` via their own
layouts and are disallowed in `robots.txt`: they are private and last one party.
The landing page is the only indexable route and carries `WebApplication`
JSON-LD. The manifest makes "Add to Home Screen" open the buzzer full-bleed.

## Tests

```bash
npm test                          # unit: scoring, names, hint order, the clock, playable tracks, pasted client IDs
npx playwright install chromium   # once
npm run test:e2e                  # the real Worker, driven over sockets and in Chromium
```

Unit tests need no server and finish in seconds.

The end-to-end suite builds the same bundle Cloudflare deploys, runs it with its
Durable Objects under `wrangler dev`, and plays games against it: the ladder and
the clock, stopping and scoring, seats and their secrets, host-only actions, and
every way a clip can go silent. Spotify's API and playback SDK are replaced by a
stand-in each spec can make refuse, stall or stay silent on demand, so nothing
needs a Spotify account or network access. The Worker's output is teed to
`test-logs/worker.log`, which is how specs check what it logged.

Set `E2E_SKIP_BUILD=1` to reuse the last build when only the specs changed.

GitHub Actions runs all three — types, unit and end-to-end — on every push to
main and every pull request (`.github/workflows/tests.yml`).

## Licence

MIT. See `LICENSE`.

## Running it

```bash
npm install
cp .env.example .env.local     # add your Spotify client ID
npm run preview                # builds and serves the real Worker locally
```

You need a Spotify app from
[developer.spotify.com/dashboard](https://developer.spotify.com/dashboard).
Copy its **Client ID** into `NEXT_PUBLIC_SPOTIFY_CLIENT_ID` — there is no client
secret, because login uses Authorization Code with PKCE.

### Use two Spotify apps, and keep localhost out of production

Make a **separate app for development**. Production registers only its HTTPS
callback; the dev app owns the loopback one:

| App | Redirect URI | Client ID lives in |
| --- | ------------ | ------------------ |
| production | `https://<your-domain>/callback` | the Cloudflare variable |
| development | `http://127.0.0.1:8787/callback` | `.env.local`, never deployed |

This matters more than it looks. A client ID is public by design — it rides in
the authorize URL, so it cannot be hidden by any flow, server-side included.
What keeps it harmless is that Spotify will only ever deliver a code to a
registered redirect URI. A loopback entry breaks that, because loopback is
*everyone's* machine: anyone holding the client ID could run their own app on
that port, drive a real Spotify consent screen bearing your app's name, and
collect tokens under your identity and quota.

With HTTPS-only in production the client ID is useless to a stranger. Spotify
sends the code to your domain, which they do not control, and your callback
cannot finish an exchange it never started — the PKCE verifier lives in the
sessionStorage of the page that began the flow.

The dev app is deliberately disposable: if it is ever abused, delete it and
production is untouched.

**Would a client secret help instead?** No — tested, not assumed. Spotify treats
this app as a public client: a token exchange sending only the client ID and a
`code_verifier` is answered with `invalid_grant` (the code was wrong), not
`invalid_client`. Client authentication is not required and there is no setting
to demand it. So moving to a server-side flow with the secret would not stop
anyone using this client ID — they would simply take the PKCE path, as anyone
can. The secret guards our own exchange, never someone else's. The redirect URI
allowlist is the control that actually binds, which is why the split above
matters more than any amount of server-side machinery.

Open the printed URL, start a room, and join from another tab or your phone.

`npm run dev` is faster for styling, but WebSockets and Durable Objects only
exist in the Worker runtime — use `npm run preview` to actually play.

### The Durable Object warning on startup

`npm run preview` prints this, and it is safe to ignore:

```
A DurableObjectNamespace in the config referenced the class "RoomDO",
but no such Durable Object class is exported from the worker.
```

`worker/index.ts` imports `.open-next/worker.js`, which wrangler cannot resolve
during its startup config pass, so it sees no exports and assumes the class is
missing. esbuild bundles the entry correctly a moment later and `RoomDO` is
there. Rooms, sockets, scoring and reconnects all work — the game is exercised
against this exact build.

The accompanying "will not work in local development" note refers to `next dev`,
which proxies bindings and genuinely cannot host a Durable Object defined in the
same Worker. That is the reason to use `preview`.

```bash
npm run typecheck
npm run cf-typegen  # regenerate Cloudflare binding types after editing wrangler.jsonc
```

## Deploying

Wired for Cloudflare's GitHub integration.

**`deploy-site` is the production branch.** Cloudflare builds from it, not from
`main`. Work lands on `main`; releasing is a deliberate merge:

```bash
git switch deploy-site
git merge main
git push origin deploy-site   # this is what triggers a build
```

That keeps `main` free for work in progress — a push to `main` deploys nothing,
so the party never gets interrupted by a half-finished commit.

Build settings in the dashboard:

- **Build command:** `npx opennextjs-cloudflare build`
- **Deploy command:** `npx wrangler deploy`

Set **`NEXT_PUBLIC_SPOTIFY_CLIENT_ID`** and **`NEXT_PUBLIC_SITE_URL`** in
Settings → Variables. Both are public values baked into the client bundle.
Canonical URLs, the sitemap and the social-card URL are built from it, and
without it they fall back to `localhost`, which crawlers and link unfurlers
will not follow. A bare host works — `https://` is assumed and a trailing slash
is trimmed. See `.env.example`.

The Durable Object migration in `wrangler.jsonc` applies on first deploy. It uses
SQLite-backed Durable Objects, which are available on the Workers free plan.

`cloudflare-env.d.ts` is committed on purpose so a fresh checkout typechecks
before anything is generated.
