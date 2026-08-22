# The Intros Game

A party music quiz, in the spirit of the intros round on *Never Mind the Buzzcocks*.
The host plays the opening seconds of a song, the room shouts at each other, and
the app keeps score.

Three seconds is the opening bid. Nobody gets it, the host hands out more — and
the prize shrinks as the clue grows.

| Clip | A right answer is worth |
| ---- | ----------------------- |
| 3s   | **15** |
| 5s   | **10** |
| 10s  | **7**  |
| 15s  | **5**  |
| the lot (30s) | **2** |
| a wrong answer, at any point | **−5** |

Guessing happens out loud, not in the app. In the modes with phones, the buzzer
only settles *who got in first* — the answer is still shouted across the room.

## Three ways to play

The host switches between these at any time, mid-game, without losing scores or
players. The mode only decides **where the sound comes out** and **who votes**.

| Mode | Who's where | Phones | Sound |
| ---- | ----------- | ------ | ----- |
| **One Phone** | All in one room | Host's only | Host's phone |
| **Buzzers In** | All in one room | Everyone | Host's phone |
| **Down the Line** | Scattered | Everyone | Every phone, in sync |

- **One Phone** — you type in everyone's names, pick the genre yourself, and tap a
  name to award or dock. Nobody else needs to open anything.
- **Buzzers In** — everyone joins with the room code, votes on the genre, and buzzes.
- **Down the Line** — for when you're on a call. The clip plays on every phone at
  once, lined up against a shared clock.

Names added in One Phone mode stay claimable: when someone joins later they can
tap "I'm Dave" and inherit that score.

## Picking the music

The host nominates four genres, the room votes, and the tally is shown — but the
host has the veto and can overrule it, which is the point of the format. In One
Phone mode there's no vote; the host just picks.

Genres are built from curated seed artists rather than a raw genre search,
because a party game needs songs people can actually name in three seconds.
*Film & TV Themes* is seeded by named piece instead, since a composer's catalogue
is mostly unnamed score cues.

## Where the audio comes from

Clips are the 30-second previews published by the **iTunes Search API**, streamed
straight from Apple's CDN into an `<audio>` element. No API key, no OAuth, no
Premium, nobody signs into anything.

Nothing is downloaded, cached, re-hosted, or cut up. The app only ever points a
player at the URL Apple publishes for that purpose.

**Why not Spotify?** Two reasons, both checked against their docs:

- The Web Playback SDK "requires a Spotify Premium subscription", so *every device
  that makes a sound* would need its own logged-in Premium account. That's fine for
  a host, but it makes Down the Line unworkable for a normal group.
- Spotify's own `preview_url` — the equivalent no-auth clip — is marked deprecated
  and returns `null` for any app created after 27 November 2024.

**The trade-off:** Apple doesn't document where in a song a preview begins, so a
clip may not start at 0:00. That's exactly why the ladder starts at three seconds
— a three-second snippet is hard wherever it lands, which makes the start point
stop mattering. If you ever want true from-the-top intros, the only sanctioned
route is Spotify's SDK with `position_ms: 0`, and the audio layer is isolated
behind `src/lib/useClip.ts` so it could be swapped.

## How it's built

- **Next.js 15** (App Router) on **Cloudflare Workers**, via `@opennextjs/cloudflare`
- One **Durable Object per room code** — the ephemeral shared state and the
  WebSocket hub. No database; a room evicts itself after six idle hours
- **localStorage** holds only player identity, so a refresh or a phone locking
  rejoins the same seat with its score intact
- `worker/index.ts` routes `/ws/<CODE>` to the room and hands everything else to Next

```
worker/room.ts        the game: state machine, scoring, redaction, WS fan-out
worker/index.ts       routes /ws/* to the Durable Object, else Next.js
src/game/             rules, ladder, phases, wire protocol, genre catalogue
src/lib/itunes.ts     queue building against the iTunes Search API
src/lib/useRoom.ts    socket, identity, NTP-style clock sync
src/lib/useClip.ts    the shared clip clock and synchronised playback
src/app/host/[code]/  the host surface
src/app/play/[code]/  the phone surface
```

The answer is withheld server-side: players receive no track metadata until the
reveal, and in Down the Line they get the audio URL *without* the title.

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

## Running it

```bash
npm install
npm run preview     # builds and serves the real Worker locally
```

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

Set **`NEXT_PUBLIC_SITE_URL`** to the deployed origin (Settings → Variables).
Canonical URLs, the sitemap and the social-card URL are built from it, and
without it they fall back to `localhost`, which crawlers and link unfurlers
will not follow. A bare host works — `https://` is assumed and a trailing slash
is trimmed. See `.env.example`.

The Durable Object migration in `wrangler.jsonc` applies on first deploy. It uses
SQLite-backed Durable Objects, which are available on the Workers free plan.

`cloudflare-env.d.ts` is committed on purpose so a fresh checkout typechecks
before anything is generated.
