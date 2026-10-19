import { DurableObject } from 'cloudflare:workers'
import type {
  ClientMessage, ClipState, GenreOption, Phase, Player, RoomView, RoundState, ServerMessage, Track,
} from '../src/game/types'
import { GENRE_BY_ID, toOption } from '../src/game/genres'
import {
  GUEST_MESSAGES, LADDER, MAX_PLAYERS, POINTS_WRONG, ROOM_CLOSE, ROUNDS_PER_GAME, cleanName, clampRounds,
  clipMsAtStage, defaultName, isLastRung, pointsAtStage, sameName, type Mode,
} from '../src/game/rules'

/** Rooms are ephemeral: an idle one evicts itself rather than lingering. */
const IDLE_EVICT_MS = 6 * 60 * 60 * 1000
/** The eviction alarm is pushed back at most this often, and this much further out. */
const ALARM_REARM_MS = 60 * 60 * 1000

/** A second dock for the same player inside this is the same tap landing twice. */
const DOUBLE_TAP_MS = 1200

/*
 * Each socket's message budget. A phone sends a hello and five pings in its
 * first second, then a ping every thirty; a host tapping as fast as they can
 * manages a few a second. Sixty at once and two a second after that is far
 * beyond either, while a script firing thousands is heard for the first sixty
 * and then dropped, at no cost to the room.
 */
const BUDGET_BURST = 60
const BUDGET_PER_SECOND = 2

interface RoomState {
  code: string
  /** Set by /create, which only the room API reaches. Nobody is seated before it. */
  opened: boolean
  mode: Mode
  phase: Phase
  hostId: string | null
  players: Player[]
  genreOptions: GenreOption[]
  votes: Record<string, string>
  voteClosed: boolean
  chosenGenre: GenreOption | null
  roundCount: number
  /** playerId -> seat secret. Server-only; never copied into a view. */
  secrets: Record<string, string>
  /** playerId -> when its last socket went. Server-only; says which empty seat has waited longest. */
  leftAt: Record<string, number>
  queue: Track[]
  round: RoundState | null
  error: string | null
}

interface Session {
  playerId: string
  isHost: boolean
}

function freshState(code: string): RoomState {
  return {
    code,
    opened: false,
    mode: 'one-phone',
    phase: 'lobby',
    hostId: null,
    players: [],
    genreOptions: [],
    votes: {},
    voteClosed: false,
    chosenGenre: null,
    roundCount: ROUNDS_PER_GAME,
    secrets: {},
    leftAt: {},
    queue: [],
    round: null,
    error: null,
  }
}

const cuedClip = (stage: number): ClipState => ({
  status: 'cued',
  elapsedMs: 0,
  since: Date.now(),
  limitMs: clipMsAtStage(stage),
})

/** Elapsed clip time right now, clamped to this rung's limit. Silence before the first note doesn't count. */
function elapsedNow(clip: ClipState): number {
  const raw = clip.status === 'playing' && !clip.starting ? clip.elapsedMs + (Date.now() - clip.since) : clip.elapsedMs
  return Math.max(0, Math.min(raw, clip.limitMs))
}

/** 128 bits, unguessable, only ever sent to the socket that owns the seat. */
const newSecret = () => crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')

/**
 * A clip report about some take other than the one now cued: it crossed a
 * replay, a new rung or the next song on the wire. A report that names no
 * take is taken as reports always were.
 */
function staleTake(round: RoundState, report: { index?: number; stage?: number; take?: number }): boolean {
  return (
    (report.index !== undefined && report.index !== round.index) ||
    (report.stage !== undefined && report.stage !== round.stage) ||
    (report.take !== undefined && report.take !== round.take)
  )
}

export class RoomDO extends DurableObject {
  private state!: RoomState
  /** Diagnostics budget per room, so a misbehaving host cannot flood the logs. */
  private diagCount = 0
  private diagWindowStart = 0
  /** Each socket's message budget. Memory only: a room that hibernates has nobody flooding it. */
  private budgets = new WeakMap<WebSocket, { tokens: number; at: number }>()
  /** When each player was last docked, to tell a double-tap from a second wrong guess. Memory only. */
  private docked = new Map<string, number>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Hibernation wipes memory, so rehydrate before serving anything.
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>('state')) ?? freshState('----')
      // Rooms saved before seats had secrets.
      this.state.secrets ??= {}
      // Rooms saved before the opened flag: one with a host was plainly opened.
      this.state.opened ??= this.state.hostId !== null
      // Rooms saved before empty seats could be cleared away.
      this.state.leftAt ??= {}
      // Rooms saved before roster seats were marked: an unclaimed seat can only be one the host typed.
      for (const p of this.state.players) if (!p.claimed) p.roster ??= true
      // Rooms saved while a wrong guess still shut a player out of the song.
      const round = this.state.round as (RoundState & { lockedOut?: string[] }) | null
      if (round && !round.misses) {
        round.misses = Object.fromEntries((round.lockedOut ?? []).map((id) => [id, 1]))
        delete round.lockedOut
      }
    })
  }

  /** When this instance last pushed the eviction alarm back. Memory only: a woken room re-arms on its first save. */
  private alarmArmedAt = 0

  private async save() {
    await this.ctx.storage.put('state', this.state)
    /*
     * Every alarm write is a storage write, and re-arming on every save doubled
     * what a game costs against the Free plan's daily allowance. Re-arming at
     * most hourly, an hour further out, keeps a room for six to seven idle
     * hours — never fewer than six.
     */
    const now = Date.now()
    if (now - this.alarmArmedAt < ALARM_REARM_MS) return
    this.alarmArmedAt = now
    await this.ctx.storage.setAlarm(now + IDLE_EVICT_MS + ALARM_REARM_MS)
  }

  async alarm() {
    await this.ctx.storage.deleteAll()
    // Memory must go too: the closes below fire presence updates, and a
    // reconnecting tab would otherwise prove its old secret against the
    // in-memory copy and save the whole room straight back.
    this.state = freshState(this.state.code)
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, { t: 'error', message: 'This room has expired.' })
      ws.close(ROOM_CLOSE.expired, 'room expired')
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname.endsWith('/exists')) {
      return Response.json({ exists: this.state.opened })
    }

    if (url.pathname.endsWith('/create')) {
      // Only the room API calls this, after checking /exists, so a code is
      // claimed exactly once until the room expires.
      const code = url.searchParams.get('code') ?? '----'
      if (!this.state.opened) {
        this.state = { ...freshState(code), opened: true }
        await this.save()
      }
      return Response.json({ code: this.state.code })
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 })
    }

    // A room reached by its link before /create — or after expiry — must still
    // know its own code, not show the room as "----".
    const code = url.pathname.match(/\/ws\/([A-Z0-9]{4})$/i)?.[1]?.toUpperCase()
    if (code && this.state.code === '----') this.state.code = code

    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  /* ------------------------------------------------------------------ */

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    // Counted before anything else, pings included: every frame wakes the room.
    if (!this.withinBudget(ws)) return
    if (typeof raw !== 'string') return
    let msg: ClientMessage
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    // `null` parses fine and `{}` has no type; neither may reach a handler.
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return

    // The clock probe must answer even before the socket has an identity.
    if (msg.t === 'ping') {
      this.send(ws, { t: 'pong', sent: msg.sent, now: Date.now() })
      return
    }

    if (msg.t === 'hello') {
      await this.onHello(ws, msg)
      return
    }

    const session = this.session(ws)
    if (!session) return

    // A double-tap, a stale report, a vote for what you already voted for:
    // a message that leaves the room as it was costs no storage write and no
    // room-wide push. Judging by the outcome rather than in each handler
    // means a new message cannot forget to.
    const before = JSON.stringify(this.state)
    this.onMessage(session, msg)
    if (JSON.stringify(this.state) === before) return
    await this.save()
    this.broadcast()
  }

  webSocketClose(ws: WebSocket) {
    this.markOffline(ws)
  }

  webSocketError(ws: WebSocket) {
    this.markOffline(ws)
  }

  private markOffline(ws: WebSocket) {
    const session = this.session(ws)
    if (!session) return
    const player = this.state.players.find((p) => p.id === session.playerId)
    if (!player?.connected) return
    // The seat may still be held: a second tab, or a phone that rejoined on a
    // new socket before its old one timed out. Going offline then showed a
    // live player as gone, and left their seat open to being cleared away.
    const held = this.ctx
      .getWebSockets()
      .some((other) => other !== ws && other.readyState === WebSocket.OPEN && this.session(other)?.playerId === player.id)
    if (held) return
    player.connected = false
    this.state.leftAt[player.id] = Date.now()
    void this.save()
    this.broadcast()
  }

  /** Takes one message from this socket's budget, or says the budget is spent. */
  private withinBudget(ws: WebSocket): boolean {
    const now = Date.now()
    const budget = this.budgets.get(ws) ?? { tokens: BUDGET_BURST, at: now }
    budget.tokens = Math.min(BUDGET_BURST, budget.tokens + ((now - budget.at) / 1000) * BUDGET_PER_SECOND)
    budget.at = now
    this.budgets.set(ws, budget)
    if (budget.tokens < 1) return false
    budget.tokens -= 1
    return true
  }

  private session(ws: WebSocket): Session | null {
    try {
      return (ws.deserializeAttachment() as Session) ?? null
    } catch {
      return null
    }
  }

  private send(ws: WebSocket, msg: ServerMessage) {
    try {
      ws.send(JSON.stringify(msg))
    } catch {
      /* socket already gone */
    }
  }

  /* ------------------------------------------------------------------ */

  private async onHello(ws: WebSocket, msg: Extract<ClientMessage, { t: 'hello' }>) {
    // A socket that already holds a seat is saying hello again, not joining:
    // one socket must never be able to fill the room with repeated hellos.
    const current = this.session(ws)
    const seated = current ? this.state.players.find((p) => p.id === current.playerId) : undefined

    // Nor may saying it cost anything. The seat is already live, so this
    // socket alone is told again who it is, with no write and no room-wide push.
    if (seated?.connected) {
      const session: Session = { playerId: seated.id, isHost: this.state.hostId === seated.id }
      this.send(ws, { t: 'identity', playerId: seated.id, secret: this.state.secrets[seated.id], isHost: session.isHost })
      this.send(ws, { t: 'state', view: this.viewFor(session) })
      return
    }

    const before = JSON.stringify(this.state)

    /*
     * Every view lists every player's id, and the host's, so an id proves
     * nothing. Resuming a seat — the host's included — takes the secret that
     * was handed to that seat's own socket. Without it a guest could reconnect
     * as the host, end the game and read every answer, or take another guest's
     * score, using nothing but what the room had already shown them.
     */
    const expected = msg.playerId ? this.state.secrets[msg.playerId] : undefined
    const proven = Boolean(expected && typeof msg.secret === 'string' && msg.secret === expected)
    const claimedId = proven ? msg.playerId : seated ? seated.id : null
    let player = seated ?? (claimedId ? this.state.players.find((p) => p.id === claimedId) : undefined)

    // A returning host reclaims the room even if their roster entry is gone.
    const isReturningHost = Boolean(claimedId && this.state.hostId === claimedId)

    if (!player) {
      // Nobody has opened this room. Seating anyone here — a host included —
      // would let a typo'd link conjure a phantom room, and let a stranger
      // squat a code by simply connecting to it and claiming the host's seat.
      // Rooms are opened through the room API alone, which is rate limited.
      if (!this.state.opened) {
        this.send(ws, { t: 'error', message: 'That room isn’t open. Start one from the front page, or check the code with the host.' })
        ws.close(ROOM_CLOSE.noRoom, 'no such room')
        return
      }
      // The host's own seat is never refused over its name: whoever reaches a
      // fresh room first must not be able to lock the host out by taking it.
      const hostSeat = isReturningHost || (this.state.hostId === null && msg.asHost)
      const wanted = cleanName(msg.name)
      const twin = wanted && !hostSeat ? this.state.players.find((p) => sameName(p.name, wanted)) : undefined

      if (twin && !twin.claimed) {
        // The host typed this name in for them. Sitting them straight down in
        // it spares the "I'm Dave" tap, and stops a second Dave appearing.
        player = twin
        player.claimed = true
        player.connected = true
      } else if (twin) {
        // Names are one per room. A seat is resumed by its secret, never by
        // its name, so a second Dave is somebody else and must pick again.
        this.send(ws, { t: 'error', code: 'name-taken', message: `Someone here is already called ${twin.name}. Pick another name.` })
        ws.close(ROOM_CLOSE.nameTaken, 'name taken')
        return
      } else {
        // A full room makes way by clearing a seat nobody is coming back to,
        // and turns the newcomer away only when it has none.
        const seats = this.state.players.filter((p) => p.claimed).length
        if (!isReturningHost && seats >= MAX_PLAYERS && !this.clearEmptySeat()) {
          this.send(ws, { t: 'error', message: 'This room is full.' })
          ws.close(ROOM_CLOSE.full, 'room full')
          return
        }
        player = {
          // Never adopt an id a client chose: only a proven returning host keeps theirs.
          id: isReturningHost && claimedId ? claimedId : crypto.randomUUID(),
          name: wanted || defaultName(this.state.players.map((p) => p.name)),
          score: 0,
          claimed: true,
          connected: true,
        }
        this.state.players.push(player)
      }
    } else {
      // A resumed seat keeps its name. A phone that typed "Davey" and then
      // claimed "Dave" used to rename the seat back on its next reconnect.
      player.connected = true
      player.claimed = true
    }
    delete this.state.leftAt[player.id]

    if (this.state.hostId === null && msg.asHost) this.state.hostId = player.id

    this.state.secrets[player.id] ??= newSecret()

    const session: Session = { playerId: player.id, isHost: this.state.hostId === player.id }
    ws.serializeAttachment(session)

    this.send(ws, { t: 'identity', playerId: player.id, secret: this.state.secrets[player.id], isHost: session.isHost })
    // A second tab resuming a seat that is already live changes nothing for
    // anyone else, so only this socket is sent the room.
    if (JSON.stringify(this.state) === before) {
      this.send(ws, { t: 'state', view: this.viewFor(session) })
      return
    }
    await this.save()
    this.broadcast()
  }

  private onMessage(session: Session, msg: ClientMessage) {
    const isHost = this.state.hostId === session.playerId
    const s = this.state

    // A seat the host removed keeps its socket until it closes; nothing it
    // says may count. And guests get exactly the messages listed, no more.
    if (!s.players.some((p) => p.id === session.playerId)) return
    if (!isHost && !GUEST_MESSAGES.has(msg.t)) return

    switch (msg.t) {
      /* ---- host: room setup ---- */
      case 'setMode': {
        if (!isHost) return
        s.mode = msg.mode
        // Voting is meaningless with no player devices; hand the pick to the host.
        if (msg.mode === 'one-phone' && s.phase === 'genre') {
          s.voteClosed = true
        }
        break
      }
      case 'addRoster': {
        if (!isHost) return
        const name = cleanName(msg.name)
        // Names are one per room, which is what lets a phone find its seat by name.
        if (!name || s.players.length >= MAX_PLAYERS || s.players.some((p) => sameName(p.name, name))) return
        s.players.push({ id: crypto.randomUUID(), name, score: 0, claimed: false, connected: false, roster: true })
        break
      }
      case 'claim': {
        const target = s.players.find((p) => p.id === msg.playerId)
        if (!target || target.claimed) return
        const mine = s.players.find((p) => p.id === session.playerId)
        // Only a seat with nothing to lose may claim: one the phone joined
        // itself, still on nothing. Tapping "I'm Dave" then "I'm Priya" used to
        // delete Dave and merge his points into Priya's. The claimed seat stays
        // a roster seat, so each phone gets one claim.
        if (!mine || mine.roster || mine.score !== 0) return
        target.claimed = true
        target.connected = true
        s.players = s.players.filter((p) => p.id !== mine.id)
        if (s.hostId === mine.id) s.hostId = target.id
        if (s.votes[mine.id]) {
          s.votes[target.id] = s.votes[mine.id]
          delete s.votes[mine.id]
        }
        // The round's bookkeeping follows too, or a pending buzz would be
        // judged against nobody and a miss would be counted against no one.
        if (s.round) {
          for (const buzz of s.round.buzzes) if (buzz.playerId === mine.id) buzz.playerId = target.id
          const missed = s.round.misses[mine.id]
          if (missed) {
            s.round.misses[target.id] = (s.round.misses[target.id] ?? 0) + missed
            delete s.round.misses[mine.id]
          }
          if (s.round.winnerId === mine.id) s.round.winnerId = target.id
        }

        /*
         * The device now sits in the claimed seat. It used to keep pointing at
         * the player just deleted, so its buzzes landed on nobody and a correct
         * answer scored for no one. Move its credential and every socket it
         * holds onto the seat, and tell it who it is now.
         */
        s.secrets[target.id] = s.secrets[mine.id] ?? newSecret()
        delete s.secrets[mine.id]
        for (const other of this.ctx.getWebSockets()) {
          if (this.session(other)?.playerId !== mine.id) continue
          const moved: Session = { playerId: target.id, isHost: s.hostId === target.id }
          other.serializeAttachment(moved)
          this.send(other, { t: 'identity', playerId: target.id, secret: s.secrets[target.id], isHost: moved.isHost })
        }
        break
      }
      case 'removePlayer': {
        if (!isHost || msg.playerId === s.hostId) return
        this.dropSeat(msg.playerId)
        // Removal must mean removed: the seat's sockets are told and closed,
        // and the close code stops their client reconnecting as a new player.
        for (const other of this.ctx.getWebSockets()) {
          if (this.session(other)?.playerId !== msg.playerId) continue
          this.send(other, { t: 'error', message: 'The host removed you from the room.' })
          other.close(ROOM_CLOSE.removed, 'removed by host')
        }
        break
      }

      /* ---- genre ---- */
      case 'nominateGenres': {
        if (!isHost) return
        // Curated genres arrive by id; anything browsed — a decade, a language,
        // a playlist — arrives whole, since the room cannot look it up.
        const curated = (Array.isArray(msg.genreIds) ? msg.genreIds : [])
          .map((id) => GENRE_BY_ID.get(id))
          .filter((g): g is NonNullable<typeof g> => Boolean(g))
          .map(toOption)
        const browsed = (Array.isArray(msg.options) ? msg.options : [])
          .filter((o) => o && typeof o === 'object' && o.id && o.label)
          .map((o) => ({
            id: String(o.id).slice(0, 120),
            label: String(o.label).slice(0, 60),
            emoji: String(o.emoji ?? '🎵').slice(0, 8),
          }))
        const seen = new Set<string>()
        s.genreOptions = [...curated, ...browsed].filter((o) => !seen.has(o.id) && seen.add(o.id)).slice(0, 4)
        s.votes = {}
        s.voteClosed = false
        s.chosenGenre = null
        s.phase = 'genre'
        break
      }
      case 'vote': {
        if (s.phase !== 'genre' || s.voteClosed) return
        if (!s.genreOptions.some((g) => g.id === msg.genreId)) return
        s.votes[session.playerId] = msg.genreId
        break
      }
      case 'closeVote': {
        if (!isHost) return
        s.voteClosed = true
        break
      }
      case 'chooseGenre': {
        // The host's veto: they settle it regardless of the tally. The option
        // arrives whole so a searched playlist works the same as a curated genre.
        if (!isHost) return
        const option = msg.option
        if (!option?.id || !option.label) return
        s.chosenGenre = {
          id: String(option.id).slice(0, 120),
          label: String(option.label).slice(0, 60),
          emoji: String(option.emoji ?? '🎵').slice(0, 8),
        }
        s.voteClosed = true
        break
      }

      /* ---- play ---- */
      case 'setRoundCount': {
        if (!isHost || s.phase === 'round' || s.phase === 'reveal') return
        s.roundCount = clampRounds(msg.count)
        break
      }
      case 'start': {
        if (!isHost || !s.chosenGenre) return
        // The host's browser is now off building the queue; show everyone that.
        s.phase = 'loading'
        s.error = null
        break
      }
      case 'setQueue': {
        if (!isHost || s.phase !== 'loading') return
        const tracks = (msg.tracks ?? []).filter((t) => t && t.uri && t.name)
        if (tracks.length < 5) {
          s.error = 'Spotify only found a handful of songs for that genre. Try another.'
          s.phase = 'genre'
          break
        }
        s.queue = tracks.slice(0, s.roundCount)
        s.round = this.newRound(0)
        s.phase = 'round'
        break
      }
      case 'queueFailed': {
        // A build the host abandoned can finish late; it must not drag the
        // room out of the lobby or off a newer choice.
        if (!isHost || s.phase !== 'loading') return
        s.error = String(msg.reason ?? 'Could not build the queue.').slice(0, 200)
        s.phase = 'genre'
        break
      }
      case 'play': {
        if (!isHost || !s.round) return
        const clip = s.round.clip
        if (clip.status === 'ended') return
        clip.elapsedMs = elapsedNow(clip)
        clip.since = Date.now()
        clip.status = 'playing'
        // From the top, the host's device still has a round trip and a buffer
        // ahead of it. Counting that silence ran the countdown, then rewound it
        // when sound arrived; now the clock waits for the host to report sound.
        if (clip.elapsedMs === 0 && msg.awaitSound === true) clip.starting = true
        else delete clip.starting
        break
      }
      case 'pause': {
        if (!isHost || !s.round) return
        this.freezeClip()
        break
      }
      case 'diag': {
        // Spotify runs in the host's browser, entirely out of the server's
        // sight, so a clip could play in silence and leave no trace anywhere.
        // The host reports what it saw; this writes it to the Worker's logs.
        if (!isHost) return
        const now = Date.now()
        if (now - this.diagWindowStart > 60 * 60 * 1000) {
          this.diagWindowStart = now
          this.diagCount = 0
        }
        if (++this.diagCount > 40) return

        const detail: Record<string, string | number | boolean | null> = {}
        for (const [key, value] of Object.entries(msg.detail ?? {}).slice(0, 16)) {
          if (typeof value === 'string') detail[key.slice(0, 40)] = value.slice(0, 160)
          else if (typeof value === 'number' || typeof value === 'boolean' || value === null) detail[key.slice(0, 40)] = value
        }
        console.warn(JSON.stringify({ at: 'playback', room: s.code, event: String(msg.event).slice(0, 40), detail }))
        // Nothing about the room changed; skip the save and the broadcast.
        return
      }
      case 'clipStarted': {
        // Spotify has a round trip and a buffer between "play" and audio. The
        // countdown is only honest if it starts when the room can hear
        // something, so the host reports the real start and the clock runs
        // from here. Only a clip still waiting for sound takes it: the host may
        // repeat the report after a dropped socket, and a second one must not
        // rewind a clock that is already running. Nor may a report about an
        // earlier take start the clock on one still waiting for its first note.
        if (!isHost || !s.round || staleTake(s.round, msg)) return
        const clip = s.round.clip
        if (clip.status !== 'playing' || !clip.starting) return
        clip.since = Date.now()
        delete clip.starting
        break
      }
      case 'clipEnded': {
        // Only the host's player knows when the clip ran out. A guest sending
        // this would end the clip early and shut everyone's buzzers.
        // Only a running clip can run out, and only the take the report names.
        // The host's end report can cross a replay or extend on the wire; it
        // must not kill the fresh cued clip, nor that clip once it plays.
        if (!isHost || !s.round || staleTake(s.round, msg)) return
        const clip = s.round.clip
        if (clip.status !== 'playing') return
        clip.elapsedMs = clip.limitMs
        clip.since = Date.now()
        clip.status = 'ended'
        delete clip.starting
        break
      }
      case 'extend': {
        if (!isHost || !s.round || isLastRung(s.round.stage)) return
        if (msg.from !== undefined && msg.from !== s.round.stage) return
        s.round.stage += 1
        s.round.take = 0
        s.round.clip = cuedClip(s.round.stage)
        break
      }
      case 'setStage': {
        // Skip ahead to a longer clue. Forward only: dropping back would raise
        // the prize after the room had already heard more of the song.
        if (!isHost || !s.round) return
        const stage = Math.floor(msg.stage)
        if (!Number.isFinite(stage) || stage <= s.round.stage || stage >= LADDER.length) return
        s.round.stage = stage
        s.round.take = 0
        s.round.clip = cuedClip(stage)
        break
      }
      case 'replay': {
        // The same clue again, for a room that talked over it. The prize stays
        // where it was, and so does every miss: only a longer clue makes a
        // song cheaper, and hearing it twice wins nobody back their points.
        if (!isHost || !s.round) return
        s.round.take += 1
        s.round.clip = cuedClip(s.round.stage)
        break
      }

      /* ---- guessing ---- */
      case 'buzz': {
        if (s.mode === 'one-phone' || !s.round || s.phase !== 'round') return
        const round = s.round
        if (round.winnerId) return
        // A miss costs points, not the song: whoever was wrong may buzz again.
        if (round.buzzes.some((b) => b.playerId === session.playerId && b.verdict === 'pending')) return
        // Not before the first note either: nobody can know a song they can't hear.
        if (round.clip.status !== 'playing' || round.clip.starting) return
        // The host's browser reports the end, and a backgrounded tab reports
        // nothing. The server knows the limit too, so it closes the window
        // itself rather than take a buzz on a clue that ran out.
        if (elapsedNow(round.clip) >= round.clip.limitMs) {
          round.clip.elapsedMs = round.clip.limitMs
          round.clip.since = Date.now()
          round.clip.status = 'ended'
          break
        }

        const atMs = elapsedNow(round.clip)
        this.freezeClip()
        round.buzzes.push({ playerId: session.playerId, atMs, at: Date.now(), verdict: 'pending' })

        const who = s.players.find((p) => p.id === session.playerId)
        this.broadcastRaw({ t: 'buzz', playerId: session.playerId, name: who?.name ?? 'Someone' })
        break
      }
      case 'judge': {
        // Two buzzes can be pending at once, and a Right on each before the
        // screen catches up used to pay out twice. One winner per song, as with award.
        if (!isHost || !s.round || s.phase !== 'round' || (msg.correct && s.round.winnerId)) return
        const buzz = [...s.round.buzzes].reverse().find((b) => b.playerId === msg.playerId && b.verdict === 'pending')
        if (!buzz) return
        buzz.verdict = msg.correct ? 'correct' : 'wrong'
        this.applyScore(msg.playerId, msg.correct)
        break
      }
      case 'award': {
        // One winner per song: a second tap before the screen catches up
        // used to pay out twice. Earlier misses are no bar to it.
        if (!isHost || !s.round || s.phase !== 'round' || s.round.winnerId) return
        this.applyScore(msg.playerId, true)
        break
      }
      case 'dock': {
        // A player can be wrong more than once a song, so a second dock no
        // longer proves a double-tap. Time does: one for the same player
        // inside 1.2s is the same tap landing twice.
        if (!isHost || !s.round || s.phase !== 'round') return
        if (!s.players.some((p) => p.id === msg.playerId)) return
        const now = Date.now()
        if (now - (this.docked.get(msg.playerId) ?? 0) < DOUBLE_TAP_MS) return
        this.docked.set(msg.playerId, now)
        this.applyScore(msg.playerId, false)
        break
      }

      /* ---- round flow ---- */
      case 'reveal': {
        if (!isHost || !s.round) return
        this.freezeClip()
        s.phase = 'reveal'
        break
      }
      case 'next': {
        if (!isHost || !s.round) return
        if (msg.index !== undefined && msg.index !== s.round.index) return
        const next = s.round.index + 1
        if (next >= Math.min(s.queue.length, s.roundCount)) {
          s.phase = 'finished'
          s.round = null
        } else {
          s.round = this.newRound(next)
          s.phase = 'round'
        }
        break
      }
      case 'backToGenre': {
        // Abandon this queue but keep the night going: same players, same
        // scores, different music.
        if (!isHost) return
        s.phase = 'genre'
        s.round = null
        s.queue = []
        s.genreOptions = []
        s.votes = {}
        s.voteClosed = false
        s.chosenGenre = null
        s.error = null
        break
      }
      case 'endGame': {
        // Stop short and crown whoever is ahead.
        if (!isHost) return
        s.phase = 'finished'
        s.round = null
        break
      }
      case 'restart': {
        if (!isHost) return
        for (const p of s.players) p.score = 0
        s.phase = 'lobby'
        s.round = null
        s.queue = []
        s.genreOptions = []
        s.votes = {}
        s.voteClosed = false
        s.chosenGenre = null
        s.error = null
        break
      }
    }
  }

  /* ------------------------------------------------------------------ */

  private freezeClip() {
    const round = this.state.round
    if (!round || round.clip.status !== 'playing') return
    round.clip.elapsedMs = elapsedNow(round.clip)
    round.clip.since = Date.now()
    round.clip.status = 'paused'
    delete round.clip.starting
  }

  private applyScore(playerId: string, correct: boolean) {
    const round = this.state.round
    const player = this.state.players.find((p) => p.id === playerId)
    if (!round || !player) return

    if (correct) {
      const points = pointsAtStage(round.stage)
      player.score += points
      round.winnerId = playerId
      round.awarded = points
      this.freezeClip()
      this.state.phase = 'reveal'
    } else {
      player.score += POINTS_WRONG
      round.misses[playerId] = (round.misses[playerId] ?? 0) + 1
    }
  }

  private newRound(index: number): RoundState {
    return {
      index,
      stage: 0,
      take: 0,
      clip: cuedClip(0),
      buzzes: [],
      misses: {},
      winnerId: null,
      awarded: null,
    }
  }

  /** Takes a seat out of the room, and out of everything that points at it. */
  private dropSeat(id: string) {
    const s = this.state
    s.players = s.players.filter((p) => p.id !== id)
    delete s.votes[id]
    delete s.secrets[id]
    delete s.leftAt[id]
    if (s.round) delete s.round.misses[id]
  }

  /**
   * Makes way in a full room by clearing the seat that has stood empty
   * longest: a guest's, on no points, with no buzz waiting on it. A phone
   * that loses its secret — a cleared browser, a private tab — leaves one
   * behind every time, and a room full of them used to turn real guests away.
   * Roster names, the host and anyone with points are never cleared.
   */
  private clearEmptySeat(): boolean {
    const s = this.state
    const waiting = new Set(s.round?.buzzes.filter((b) => b.verdict === 'pending').map((b) => b.playerId))
    const ghost = s.players
      .filter((p) => !p.connected && !p.roster && p.score === 0 && p.id !== s.hostId && !waiting.has(p.id))
      .sort((a, b) => (s.leftAt[a.id] ?? 0) - (s.leftAt[b.id] ?? 0))[0]
    if (!ghost) return false
    this.dropSeat(ghost.id)
    return true
  }

  /* ------------------------------------------------------------------ */

  private viewFor(session: Session): RoomView {
    const s = this.state
    const isHost = s.hostId === session.playerId
    const round = s.round
    const track = round ? (s.queue[round.index] ?? null) : null

    const voteCounts: Record<string, number> = {}
    for (const option of s.genreOptions) voteCounts[option.id] = 0
    for (const genreId of Object.values(s.votes)) {
      if (genreId in voteCounts) voteCounts[genreId] += 1
    }

    const chosen = s.chosenGenre
    const revealed = s.phase === 'reveal' || s.phase === 'finished' ? track : null

    return {
      code: s.code,
      mode: s.mode,
      phase: s.phase,
      players: s.players,
      you: { id: session.playerId, isHost },
      hostId: s.hostId ?? '',
      genreOptions: s.genreOptions,
      // Tallies are public; who voted for what never is.
      voteCounts: s.voteClosed || isHost ? voteCounts : {},
      yourVote: s.votes[session.playerId] ?? null,
      votesIn: Object.keys(s.votes).length,
      voteClosed: s.voteClosed,
      chosenGenre: chosen,
      round,
      // What the queue actually yielded, which can fall short of what was asked.
      totalRounds: Math.min(s.queue.length || s.roundCount, s.roundCount),
      roundCount: s.roundCount,
      // The host needs the answer in hand to judge; players must not see it.
      track: isHost ? track : revealed,
      revealed,
      error: s.error,
      serverNow: Date.now(),
    }
  }

  private broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      const session = this.session(ws)
      if (!session) continue
      this.send(ws, { t: 'state', view: this.viewFor(session) })
    }
  }

  private broadcastRaw(msg: ServerMessage) {
    for (const ws of this.ctx.getWebSockets()) this.send(ws, msg)
  }
}
