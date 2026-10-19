import type { Mode } from './rules'

export type Phase =
  | 'lobby'
  | 'genre'    // host picks (One Phone) or the room votes (Buzzers / Down the Line)
  | 'loading'  // building the queue
  | 'round'    // clip cued or playing, guesses live
  | 'reveal'   // track shown, points settled
  | 'finished'

export type Verdict = 'pending' | 'correct' | 'wrong'

export interface Player {
  id: string
  name: string
  score: number
  /** False for roster names the host typed in One Phone mode that nobody has claimed. */
  claimed: boolean
  connected: boolean
  /**
   * Typed in by the host rather than joined from a phone. Stays true once a
   * phone claims it, so a phone gets one claim: claiming a second name used to
   * delete the first and merge its points into the second.
   */
  roster?: boolean
}

export interface Buzz {
  playerId: string
  /** Milliseconds into the clip when they hit it. */
  atMs: number
  /** Server epoch ms, used only to order buzzes that land in the same tick. */
  at: number
  verdict: Verdict
}

export interface Track {
  id: string
  /** spotify:track:… — handed to the Web Playback SDK on the host's device. */
  uri: string
  name: string
  artist: string
  album: string
  artwork: string | null
  year: string | null
}

/** Authoritative clip clock. Every client derives its countdown from this. */
export interface ClipState {
  status: 'cued' | 'playing' | 'paused' | 'ended'
  /** Milliseconds already elapsed as of `since`. */
  elapsedMs: number
  /** Server epoch ms when the status last changed. */
  since: number
  /** Hard stop for this rung of the ladder. */
  limitMs: number
  /**
   * Playing from the top, but the host's device has not reported sound yet.
   * The clock holds and the buzzers stay shut until it does, so the room's
   * countdown starts with the music rather than with the tap.
   */
  starting?: boolean
}

export interface GenreOption {
  id: string
  label: string
  emoji: string
}

export interface RoundState {
  index: number
  stage: number
  /** Bumped by a replay, so playback restarts rather than resuming. */
  take: number
  clip: ClipState
  buzzes: Buzz[]
  /**
   * Wrong guesses this round, by player. Each costs points but shuts nobody
   * out: a player can miss twice and still take the song on a third go.
   */
  misses: Record<string, number>
  winnerId: string | null
  awarded: number | null
}

/** What a client is sent. The track is withheld from players until the reveal. */
export interface RoomView {
  code: string
  mode: Mode
  phase: Phase
  players: Player[]
  you: { id: string; isHost: boolean }
  hostId: string

  genreOptions: GenreOption[]
  /** Tallies only, until the vote closes. Nobody sees who voted for what. */
  voteCounts: Record<string, number>
  yourVote: string | null
  votesIn: number
  voteClosed: boolean
  chosenGenre: GenreOption | null

  round: RoundState | null
  totalRounds: number
  /** How many songs the host lined up for this game. */
  roundCount: number
  /** Populated for the host always; for players only once revealed. */
  track: Track | null
  /** Set on reveal so players can see what they missed. */
  revealed: Track | null
  error: string | null
  serverNow: number
}

/* ---- wire protocol ---- */

export type ClientMessage =
  // Resuming a seat needs its secret as well as its id: ids are public, since
  // every view lists every player, so an id alone must never grant a seat.
  | { t: 'hello'; playerId: string | null; secret: string | null; name: string; asHost: boolean }
  | { t: 'ping'; sent: number }
  | { t: 'setMode'; mode: Mode }
  | { t: 'addRoster'; name: string }
  | { t: 'claim'; playerId: string }
  | { t: 'removePlayer'; playerId: string }
  // Curated genres by id, or any browsed option (a decade, a language, a
  // playlist) whole — the room cannot look those up.
  | { t: 'nominateGenres'; genreIds?: string[]; options?: GenreOption[] }
  | { t: 'vote'; genreId: string }
  | { t: 'closeVote' }
  // Carries the whole option, so a Spotify playlist can stand in for a genre.
  | { t: 'chooseGenre'; option: GenreOption }
  | { t: 'setRoundCount'; count: number }
  | { t: 'start' }
  // The host builds the queue with their own Spotify token and hands it over,
  // so no access token ever reaches the server.
  | { t: 'setQueue'; tracks: Track[] }
  | { t: 'queueFailed'; reason: string }
  // `awaitSound`: the host has a Spotify device, so hold the clock until it
  // reports sound. Without one nothing will report, and the clock runs at once.
  | { t: 'play'; awaitSound?: boolean }
  | { t: 'pause' }
  // Both reports name the take they are about (round index, rung, replay
  // count). One that crosses a replay or a new rung on the wire is ignored
  // rather than ending, or starting the clock on, a take it never saw.
  | { t: 'clipEnded'; index?: number; stage?: number; take?: number }
  // Sound actually started on the host's device; restart the shared countdown
  // from here so it matches what the room can hear.
  | { t: 'clipStarted'; index?: number; stage?: number; take?: number }
  // Playback trouble seen in the host's browser, where the server cannot look.
  // Recorded only so it lands in the Worker's logs.
  | { t: 'diag'; event: string; detail: Record<string, string | number | boolean | null> }
  // `from` is the rung being left, so a double-tap cannot climb two rungs.
  | { t: 'extend'; from?: number }
  // Play the same clue again from the top, without moving up the ladder.
  | { t: 'replay' }
  // Jump straight to a longer rung, skipping the ones between.
  | { t: 'setStage'; stage: number }
  | { t: 'buzz' }
  | { t: 'judge'; playerId: string; correct: boolean }
  | { t: 'award'; playerId: string }
  | { t: 'dock'; playerId: string }
  | { t: 'reveal' }
  // `index` is the song being left, so a double-tap cannot skip one unheard.
  | { t: 'next'; index?: number }
  // Ways out of a game in progress, all host-only.
  | { t: 'backToGenre' }   // keep the scores, pick different music
  | { t: 'endGame' }       // stop here and crown whoever is ahead
  | { t: 'restart' }       // back to the lobby, scores wiped

export type ServerMessage =
  | { t: 'state'; view: RoomView }
  | { t: 'pong'; sent: number; now: number }
  | { t: 'buzz'; playerId: string; name: string }
  // Sent only to the socket it belongs to. The secret appears in no view.
  | { t: 'identity'; playerId: string; secret: string; isHost: boolean }
  // `code` says what the client can do about it: 'name-taken' means pick
  // another name and join again.
  | { t: 'error'; message: string; code?: 'name-taken' }
