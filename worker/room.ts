import { DurableObject } from 'cloudflare:workers'
import type {
  ClientMessage, ClipState, GenreOption, Phase, Player, RoomView, RoundState, ServerMessage, Track,
} from '../src/game/types'
import { GENRE_BY_ID, toOption } from '../src/game/genres'
import {
  LADDER, MAX_PLAYERS, POINTS_WRONG, ROUNDS_PER_GAME, cleanName, clampRounds, clipMsAtStage,
  isLastRung, pointsAtStage, type Mode,
} from '../src/game/rules'

/** Rooms are ephemeral: an idle one evicts itself rather than lingering. */
const IDLE_EVICT_MS = 6 * 60 * 60 * 1000

interface RoomState {
  code: string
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

/** Elapsed clip time right now, clamped to this rung's limit. */
function elapsedNow(clip: ClipState): number {
  const raw = clip.status === 'playing' ? clip.elapsedMs + (Date.now() - clip.since) : clip.elapsedMs
  return Math.max(0, Math.min(raw, clip.limitMs))
}

/** 128 bits, unguessable, only ever sent to the socket that owns the seat. */
const newSecret = () => crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')

export class RoomDO extends DurableObject {
  private state!: RoomState
  /** Diagnostics budget per room, so a misbehaving host cannot flood the logs. */
  private diagCount = 0
  private diagWindowStart = 0

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Hibernation wipes memory, so rehydrate before serving anything.
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>('state')) ?? freshState('----')
      // Rooms saved before seats had secrets.
      this.state.secrets ??= {}
    })
  }

  private async save() {
    await this.ctx.storage.put('state', this.state)
    await this.ctx.storage.setAlarm(Date.now() + IDLE_EVICT_MS)
  }

  async alarm() {
    await this.ctx.storage.deleteAll()
    for (const ws of this.ctx.getWebSockets()) {
      ws.close(1000, 'room expired')
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname.endsWith('/exists')) {
      return Response.json({ exists: this.state.hostId !== null || this.state.players.length > 0 })
    }

    if (url.pathname.endsWith('/create')) {
      const code = url.searchParams.get('code') ?? '----'
      if (this.state.hostId === null && this.state.players.length === 0) {
        this.state = freshState(code)
        await this.save()
      }
      return Response.json({ code: this.state.code })
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 })
    }

    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  /* ------------------------------------------------------------------ */

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string') return
    let msg: ClientMessage
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }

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

    await this.onMessage(session, msg)
  }

  webSocketClose(ws: WebSocket) {
    this.markPresence(ws, false)
  }

  webSocketError(ws: WebSocket) {
    this.markPresence(ws, false)
  }

  private markPresence(ws: WebSocket, connected: boolean) {
    const session = this.session(ws)
    if (!session) return
    const player = this.state.players.find((p) => p.id === session.playerId)
    if (!player || player.connected === connected) return
    player.connected = connected
    void this.save()
    this.broadcast()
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
    const name = cleanName(msg.name) || 'Player'

    /*
     * Every view lists every player's id, and the host's, so an id proves
     * nothing. Resuming a seat — the host's included — takes the secret that
     * was handed to that seat's own socket. Without it a guest could reconnect
     * as the host, end the game and read every answer, or take another guest's
     * score, using nothing but what the room had already shown them.
     */
    const expected = msg.playerId ? this.state.secrets[msg.playerId] : undefined
    const proven = Boolean(expected && typeof msg.secret === 'string' && msg.secret === expected)
    const claimedId = proven ? msg.playerId : null
    let player = claimedId ? this.state.players.find((p) => p.id === claimedId) : undefined

    // A returning host reclaims the room even if their roster entry is gone.
    const isReturningHost = Boolean(claimedId && this.state.hostId === claimedId)

    if (!player) {
      if (!isReturningHost && this.state.players.filter((p) => p.claimed).length >= MAX_PLAYERS) {
        this.send(ws, { t: 'error', message: 'This room is full.' })
        return
      }
      player = {
        // Never adopt an id a client chose: only a proven returning host keeps theirs.
        id: isReturningHost && claimedId ? claimedId : crypto.randomUUID(),
        name,
        score: 0,
        claimed: true,
        connected: true,
      }
      this.state.players.push(player)
    } else {
      player.connected = true
      player.claimed = true
      if (name && name !== 'Player') player.name = name
    }

    if (this.state.hostId === null && msg.asHost) this.state.hostId = player.id

    this.state.secrets[player.id] ??= newSecret()

    const session: Session = { playerId: player.id, isHost: this.state.hostId === player.id }
    ws.serializeAttachment(session)

    this.send(ws, { t: 'identity', playerId: player.id, secret: this.state.secrets[player.id], isHost: session.isHost })
    await this.save()
    this.broadcast()
  }

  private async onMessage(session: Session, msg: ClientMessage) {
    const isHost = this.state.hostId === session.playerId
    const s = this.state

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
        if (!name || s.players.length >= MAX_PLAYERS) return
        s.players.push({ id: crypto.randomUUID(), name, score: 0, claimed: false, connected: false })
        break
      }
      case 'claim': {
        const target = s.players.find((p) => p.id === msg.playerId)
        if (!target || target.claimed) return
        const mine = s.players.find((p) => p.id === session.playerId)
        if (!mine) return
        // Absorb the roster entry's score, then drop the duplicate.
        target.claimed = true
        target.connected = true
        target.score += mine.score
        s.players = s.players.filter((p) => p.id !== mine.id)
        if (s.hostId === mine.id) s.hostId = target.id
        if (s.votes[mine.id]) {
          s.votes[target.id] = s.votes[mine.id]
          delete s.votes[mine.id]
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
        s.players = s.players.filter((p) => p.id !== msg.playerId)
        delete s.votes[msg.playerId]
        delete s.secrets[msg.playerId]
        break
      }

      /* ---- genre ---- */
      case 'nominateGenres': {
        if (!isHost) return
        s.genreOptions = msg.genreIds
          .map((id) => GENRE_BY_ID.get(id))
          .filter((g): g is NonNullable<typeof g> => Boolean(g))
          .map(toOption)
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
        if (!isHost) return
        s.error = msg.reason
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
        // something, so the host reports the real start and we re-stamp.
        if (!isHost || !s.round) return
        const clip = s.round.clip
        if (clip.status !== 'playing' || clip.elapsedMs > 0) return
        clip.since = Date.now()
        break
      }
      case 'clipEnded': {
        // Only the host's player knows when the clip ran out. A guest sending
        // this would end the clip early and shut everyone's buzzers.
        if (!isHost || !s.round) return
        const clip = s.round.clip
        clip.elapsedMs = clip.limitMs
        clip.since = Date.now()
        clip.status = 'ended'
        break
      }
      case 'extend': {
        if (!isHost || !s.round || isLastRung(s.round.stage)) return
        s.round.stage += 1
        s.round.take = 0
        s.round.clip = cuedClip(s.round.stage)
        // A longer clue is a fresh shot for everyone, including the wrong guessers.
        s.round.lockedOut = []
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
        s.round.lockedOut = []
        break
      }
      case 'replay': {
        // The same clue again. Nobody gets a second go at guessing it — the
        // lockouts and the prize stay exactly where they were.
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
        if (round.lockedOut.includes(session.playerId)) return
        if (round.buzzes.some((b) => b.playerId === session.playerId && b.verdict === 'pending')) return
        if (round.clip.status !== 'playing') return

        const atMs = elapsedNow(round.clip)
        this.freezeClip()
        round.buzzes.push({ playerId: session.playerId, atMs, at: Date.now(), verdict: 'pending' })

        const who = s.players.find((p) => p.id === session.playerId)
        this.broadcastRaw({ t: 'buzz', playerId: session.playerId, name: who?.name ?? 'Someone' })
        break
      }
      case 'judge': {
        if (!isHost || !s.round) return
        const buzz = [...s.round.buzzes].reverse().find((b) => b.playerId === msg.playerId && b.verdict === 'pending')
        if (!buzz) return
        buzz.verdict = msg.correct ? 'correct' : 'wrong'
        this.applyScore(msg.playerId, msg.correct)
        break
      }
      case 'award': {
        if (!isHost || !s.round) return
        this.applyScore(msg.playerId, true)
        break
      }
      case 'dock': {
        if (!isHost || !s.round) return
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

    await this.save()
    this.broadcast()
  }

  /* ------------------------------------------------------------------ */

  private freezeClip() {
    const round = this.state.round
    if (!round || round.clip.status !== 'playing') return
    round.clip.elapsedMs = elapsedNow(round.clip)
    round.clip.since = Date.now()
    round.clip.status = 'paused'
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
      if (!round.lockedOut.includes(playerId)) round.lockedOut.push(playerId)
    }
  }

  private newRound(index: number): RoundState {
    return {
      index,
      stage: 0,
      take: 0,
      clip: cuedClip(0),
      buzzes: [],
      lockedOut: [],
      winnerId: null,
      awarded: null,
    }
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
