package com.isstiaung.intros.room

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import java.util.UUID

/** One connection to the room: a player's browser over the phone's Wi-Fi, or the host's own screen. */
interface Peer {
    fun send(text: String)
    fun close(code: Int, reason: String)
    /** Who this connection sits as, once it has said hello. */
    var session: Session?
}

data class Session(val playerId: String, val isHost: Boolean)

/** Where the room keeps itself, so the app coming back after being killed finds the game where it was. */
interface RoomStore {
    fun load(): String?
    fun save(json: String)
}

@Serializable
data class RoomState(
    val code: String,
    var mode: Mode = Mode.ONE_PHONE,
    var phase: Phase = Phase.LOBBY,
    var hostId: String? = null,
    val players: MutableList<Player> = mutableListOf(),
    var genreOptions: List<GenreOption> = emptyList(),
    val votes: MutableMap<String, String> = mutableMapOf(),
    var voteClosed: Boolean = false,
    var chosenGenre: GenreOption? = null,
    var roundCount: Int = ROUNDS_PER_GAME,
    /** playerId -> seat secret. Never copied into a view. */
    val secrets: MutableMap<String, String> = mutableMapOf(),
    /** playerId -> when its last connection went. Says which empty seat has waited longest. */
    val leftAt: MutableMap<String, Long> = mutableMapOf(),
    /** The songs so far. The phone adds each one as it cues it, rather than a whole list up front. */
    val queue: MutableList<Track> = mutableListOf(),
    /** No more songs are coming: the playlist ran out. */
    var queueEnded: Boolean = false,
    /** The round waiting for its song while the phone cues it. */
    var pendingIndex: Int? = null,
    var round: RoundState? = null,
    var error: String? = null,
    /** This game's songs so far, for the history. Cleared only when the scores are. */
    val played: MutableList<PlayedSong> = mutableListOf(),
    var nightId: String? = null,
    var nightStartedAt: Long? = null,
)

/*
 * Each connection's message budget. A phone sends a hello and five pings in its
 * first second, then a ping every thirty; a host tapping as fast as they can
 * manages a few a second. Sixty at once and two a second after that is far
 * beyond either, while a script firing thousands is heard for the first sixty.
 */
private const val BUDGET_BURST = 60.0
private const val BUDGET_PER_SECOND = 2.0

/** A second dock for the same player inside this is the same tap landing twice. */
private const val DOUBLE_TAP_MS = 1200L

/**
 * A second undo inside this is the same tap landing twice. The count the
 * screen sends stops one that lands before the screen has caught up, but the
 * screen catches up faster than a finger taps twice, and the second tap took
 * back the wrong guess before as well.
 */
private const val UNDO_AGAIN_MS = 600L

private val stateJson = Json { encodeDefaults = true; explicitNulls = true; ignoreUnknownKeys = true }

/**
 * The room: the game's whole state and rules, run by the host's phone. A port
 * of the Cloudflare Durable Object in worker/room.ts, which the web player
 * page still talks to word for word.
 *
 * One lock guards everything. Connections arrive on the phone's server
 * threads, the host's taps on the main thread and the engine's reports on its
 * own, and the room is small enough that taking turns costs nothing.
 */
class Room(
    code: String,
    private val clock: () -> Long = System::currentTimeMillis,
    private val store: RoomStore? = null,
    private val newId: () -> String = { UUID.randomUUID().toString() },
    private val log: (String) -> Unit = {},
    /** A game to keep in the history: each time it finishes, and once more if the scores are wiped. */
    private val onNight: (Night) -> Unit = {},
) {
    var state: RoomState = RoomState(code)
        private set

    private val peers = mutableListOf<Peer>()
    private val budgets = HashMap<Peer, DoubleArray>()
    /** When each player was last docked, to tell a double-tap from a second wrong guess. */
    private val docked = HashMap<String, Long>()
    /** When a tap was last taken back. */
    private var undoneAt = 0L
    private val lock = Any()

    /**
     * The room as last saved, if it was this game's. False when there was a
     * save but it couldn't be read, so the caller can keep it aside.
     */
    fun restore(): Boolean = synchronized(lock) {
        val saved = store?.load()?.takeIf { it.isNotBlank() } ?: return@synchronized true
        val restored = runCatching { stateJson.decodeFromString(RoomState.serializer(), saved) }.getOrNull() ?: return@synchronized false
        if (restored.code != state.code) return@synchronized true
        // Nobody is connected to a room that has just come back, and a clue
        // that was playing stopped when the app did.
        for (p in restored.players) p.connected = false
        restored.round?.clip?.let { clip ->
            if (clip.status == ClipStatus.PLAYING) {
                clip.status = ClipStatus.PAUSED
                clip.starting = null
                clip.since = clock()
            }
        }
        state = restored
        true
    }

    fun connect(peer: Peer) = synchronized(lock) { peers.add(peer) }

    /**
     * Seats the host's own screen, which runs in this process and needs no
     * secret to prove itself. A host whose saved secret was lost used to be
     * taken for a second "Host" and turned away, locking them out of their
     * own game.
     */
    fun seatHost(peer: Peer, name: String = "Host") = synchronized(lock) {
        if (!peers.contains(peer)) peers.add(peer)
        val s = state
        val existing = s.hostId?.let { id -> s.players.find { it.id == id } }
        val host = existing ?: Player(newId(), cleanName(name).ifEmpty { "Host" }, 0, claimed = true, connected = true).also {
            s.players.add(0, it)
            s.hostId = it.id
        }
        host.connected = true
        host.claimed = true
        s.leftAt.remove(host.id)
        s.secrets.getOrPut(host.id) { newSecret() }
        val session = Session(host.id, true)
        peer.session = session
        send(peer, IdentityMessage(host.id, s.secrets.getValue(host.id), true))
        save()
        broadcast()
    }

    fun disconnect(peer: Peer) = synchronized(lock) {
        markOffline(peer)
        peers.remove(peer)
        budgets.remove(peer)
    }

    /**
     * The host's own name, as they gave it ("What should we call you?"). The
     * host plays too, so it's a name on the board like any other: one per room.
     */
    fun renameHost(name: String) = change {
        val s = state
        val host = s.hostId?.let { id -> s.players.find { it.id == id } } ?: return@change
        val clean = cleanName(name)
        if (clean.isEmpty()) return@change
        val twin = s.players.find { it.id != host.id && sameName(it.name, clean) }
        if (twin != null) {
            // The host already typed themselves in as a name on the list: that
            // name is them. Kept apart, the board showed "Host ★" and "Tarun"
            // side by side for the same person.
            if (twin.roster != true) return@change
            host.score += twin.score
            dropSeat(twin.id)
        }
        host.name = clean
    }

    /* ------------------------------------------------------------------ */
    /* The host's phone, in-process: songs as the engine cues them.        */

    /** The engine has cued a song: it's the next round's. */
    fun queueTrack(track: Track) = change {
        val s = state
        if (s.phase == Phase.LOBBY || s.phase == Phase.GENRE || s.phase == Phase.FINISHED) return@change
        s.queue.add(track)
        val waiting = s.pendingIndex
        if (s.phase == Phase.LOADING && waiting != null && waiting >= s.roundCount) {
            s.phase = Phase.FINISHED
            s.round = null
            s.pendingIndex = null
            return@change
        }
        if (s.phase == Phase.LOADING && waiting != null && waiting < s.queue.size) {
            s.round = newRound(waiting)
            s.phase = Phase.ROUND
            s.pendingIndex = null
        }
    }

    /** The playlist has run out: the game ends after the songs already cued. */
    fun endQueue() = change {
        val s = state
        // A report from a game already left behind says nothing about this one.
        if (s.phase != Phase.LOADING && s.phase != Phase.ROUND && s.phase != Phase.REVEAL) return@change
        s.queueEnded = true
        val waiting = s.pendingIndex
        if (s.phase == Phase.LOADING && waiting != null && waiting >= s.queue.size) {
            s.phase = if (s.queue.isEmpty()) Phase.GENRE else Phase.FINISHED
            if (s.queue.isEmpty()) s.error = "That playlist had no songs left to play. Start another."
            s.round = null
            s.pendingIndex = null
        }
    }

    /**
     * The phone couldn't cue a song (no player, no skips left). Before the
     * first song that's back to picking music; once songs have played, the
     * game ends there with its scores, rather than starting over.
     */
    fun cueFailed(reason: String) = change {
        val s = state
        if (s.phase != Phase.LOADING) return@change
        s.error = reason.take(200)
        s.pendingIndex = null
        if (s.queue.isEmpty()) {
            s.phase = Phase.GENRE
        } else {
            s.queueEnded = true
            s.phase = Phase.FINISHED
            s.round = null
        }
    }

    /* ------------------------------------------------------------------ */

    fun receive(peer: Peer, raw: String) = synchronized(lock) {
        // Counted before anything else, pings included.
        if (!withinBudget(peer)) return@synchronized
        val msg = runCatching { wire.parseToJsonElement(raw) }.getOrNull() as? JsonObject ?: return@synchronized
        val t = msg.str("t") ?: return@synchronized

        // The clock probe must answer even before the connection has an identity.
        if (t == "ping") {
            send(peer, PongMessage(msg.num("sent") ?: 0.0, clock()))
            return@synchronized
        }
        if (t == "hello") {
            onHello(peer, msg)
            return@synchronized
        }
        val session = peer.session ?: return@synchronized

        // A double-tap, a stale report, a vote for what you already voted for:
        // a message that leaves the room as it was costs no save and no push.
        val before = snapshot()
        val wasFinished = state.phase == Phase.FINISHED
        onMessage(session, t, msg)
        if (snapshot() == before) return@synchronized
        if (!wasFinished && state.phase == Phase.FINISHED) keepNight()
        save()
        broadcast()
    }

    /** Runs a change from the phone itself, then saves and tells everyone if anything moved. */
    private inline fun change(block: () -> Unit) = synchronized(lock) {
        val before = snapshot()
        val wasFinished = state.phase == Phase.FINISHED
        block()
        if (snapshot() == before) return@synchronized
        if (!wasFinished && state.phase == Phase.FINISHED) keepNight()
        save()
        broadcast()
    }

    private fun snapshot(): String = stateJson.encodeToString(RoomState.serializer(), state)

    private fun save() {
        runCatching { store?.save(snapshot()) }.onFailure { log("room save failed: $it") }
    }

    private fun markOffline(peer: Peer) {
        val session = peer.session ?: return
        val player = state.players.find { it.id == session.playerId } ?: return
        if (!player.connected) return
        // The seat may still be held: a second tab, or a phone that rejoined on
        // a new connection before its old one timed out.
        val held = peers.any { it !== peer && it.session?.playerId == player.id }
        if (held) return
        player.connected = false
        state.leftAt[player.id] = clock()
        save()
        broadcast()
    }

    /** Takes one message from this connection's budget, or says the budget is spent. */
    private fun withinBudget(peer: Peer): Boolean {
        val now = clock().toDouble()
        val b = budgets.getOrPut(peer) { doubleArrayOf(BUDGET_BURST, now) }
        // Never less than no time: a phone's clock set back an hour took the
        // whole budget with it, and every tap was ignored until it caught up.
        b[0] = minOf(BUDGET_BURST, b[0] + (maxOf(0.0, now - b[1]) / 1000.0) * BUDGET_PER_SECOND)
        b[1] = now
        if (b[0] < 1) return false
        b[0] -= 1
        return true
    }

    private fun send(peer: Peer, msg: ServerMessage) {
        runCatching { peer.send(msg.toWire()) }
    }

    /* ------------------------------------------------------------------ */

    private fun onHello(peer: Peer, msg: JsonObject) {
        val s = state
        // A connection that already holds a seat is saying hello again, not
        // joining: one connection must never fill the room with repeated hellos.
        val current = peer.session
        val seated = current?.let { c -> s.players.find { it.id == c.playerId } }

        // Nor may saying it cost anything: this connection alone is told again who it is.
        if (seated?.connected == true) {
            val session = Session(seated.id, s.hostId == seated.id)
            send(peer, IdentityMessage(seated.id, s.secrets[seated.id] ?: "", session.isHost))
            send(peer, StateMessage(viewFor(session)))
            return
        }

        val before = snapshot()

        /*
         * Every view lists every player's id, and the host's, so an id proves
         * nothing. Resuming a seat, the host's included, takes the secret that
         * was handed to that seat's own connection.
         */
        val askedId = msg.str("playerId")
        val expected = askedId?.let { s.secrets[it] }
        val proven = expected != null && msg.str("secret") == expected
        val claimedId = if (proven) askedId else seated?.id
        var player = seated ?: claimedId?.let { id -> s.players.find { it.id == id } }

        // A returning host reclaims the room even if their roster entry is gone.
        val isReturningHost = claimedId != null && s.hostId == claimedId
        val asHost = msg.truthy("asHost")

        if (player == null) {
            // The host's own seat is never refused over its name: whoever reaches
            // a fresh room first must not be able to lock the host out by taking it.
            val hostSeat = isReturningHost || (s.hostId == null && asHost)
            val wanted = cleanName(msg.str("name"))
            val twin = if (wanted.isNotEmpty() && !hostSeat) s.players.find { sameName(it.name, wanted) } else null

            if (twin != null && !twin.claimed) {
                // The host typed this name in for them. Sitting them straight down
                // in it spares the "I'm Dave" tap, and stops a second Dave appearing.
                player = twin
                twin.claimed = true
                twin.connected = true
            } else if (twin != null) {
                // Names are one per room. A seat is resumed by its secret, never by
                // its name, so a second Dave is somebody else and must pick again.
                send(peer, ErrorMessage("Someone here is already called ${twin.name}. Pick another name.", "name-taken"))
                peer.close(RoomClose.NAME_TAKEN, "name taken")
                return
            } else {
                // A full room makes way by clearing a seat nobody is coming back
                // to, and turns the newcomer away only when it has none.
                val seats = s.players.count { it.claimed }
                if (!isReturningHost && seats >= MAX_PLAYERS && !clearEmptySeat()) {
                    send(peer, ErrorMessage("This room is full."))
                    peer.close(RoomClose.FULL, "room full")
                    return
                }
                val fresh = Player(
                    // Never adopt an id a client chose: only a proven returning host keeps theirs.
                    id = claimedId?.takeIf { isReturningHost } ?: newId(),
                    name = wanted.ifEmpty { defaultName(s.players.map { it.name }) },
                    score = 0,
                    claimed = true,
                    connected = true,
                )
                s.players.add(fresh)
                player = fresh
            }
        } else {
            // A resumed seat keeps its name.
            player.connected = true
            player.claimed = true
        }
        s.leftAt.remove(player.id)

        if (s.hostId == null && asHost) s.hostId = player.id
        s.secrets.getOrPut(player.id) { newSecret() }

        val session = Session(player.id, s.hostId == player.id)
        peer.session = session

        send(peer, IdentityMessage(player.id, s.secrets.getValue(player.id), session.isHost))
        // A second tab resuming a live seat changes nothing for anyone else.
        if (snapshot() == before) {
            send(peer, StateMessage(viewFor(session)))
            return
        }
        save()
        broadcast()
    }

    private fun onMessage(session: Session, t: String, msg: JsonObject) {
        val s = state
        val isHost = s.hostId == session.playerId

        // A seat the host removed keeps its connection until it closes; nothing
        // it says may count. And guests get exactly the messages listed, no more.
        if (s.players.none { it.id == session.playerId }) return
        if (!isHost && t !in GUEST_MESSAGES) return

        when (t) {
            /* ---- host: room setup ---- */
            "setMode" -> {
                val mode = when (msg.str("mode")) {
                    "one-phone" -> Mode.ONE_PHONE
                    "buzzers" -> Mode.BUZZERS
                    else -> return
                }
                s.mode = mode
                // Voting is meaningless with no player devices; hand the pick to the host.
                if (mode == Mode.ONE_PHONE && s.phase == Phase.GENRE) s.voteClosed = true
            }
            "addRoster" -> {
                val name = cleanName(msg.str("name"))
                // Names are one per room, which is what lets a phone find its seat by name.
                if (name.isEmpty() || s.players.size >= MAX_PLAYERS || s.players.any { sameName(it.name, name) }) return
                s.players.add(Player(newId(), name, 0, claimed = false, connected = false, roster = true))
            }
            "claim" -> {
                val target = s.players.find { it.id == msg.str("playerId") }
                if (target == null || target.claimed) return
                val mine = s.players.find { it.id == session.playerId }
                // Only a seat with nothing to lose may claim: one the phone joined
                // itself, still on nothing. The claimed seat stays a roster seat,
                // so each phone gets one claim.
                if (mine == null || mine.roster == true || mine.score != 0) return
                target.claimed = true
                target.connected = true
                s.players.removeAll { it.id == mine.id }
                if (s.hostId == mine.id) s.hostId = target.id
                s.votes.remove(mine.id)?.let { s.votes[target.id] = it }
                // The round's bookkeeping follows too, or a pending buzz would be
                // judged against nobody and a miss counted against no one.
                s.round?.let { round ->
                    for (buzz in round.buzzes) if (buzz.playerId == mine.id) buzz.playerId = target.id
                    round.misses.remove(mine.id)?.let { missed -> round.misses[target.id] = (round.misses[target.id] ?: 0) + missed }
                    if (round.winnerId == mine.id) round.winnerId = target.id
                }
                // The device now sits in the claimed seat: move its credential and
                // every connection it holds onto the seat, and tell it who it is now.
                s.secrets[target.id] = s.secrets.remove(mine.id) ?: newSecret()
                for (other in peers) {
                    if (other.session?.playerId != mine.id) continue
                    val moved = Session(target.id, s.hostId == target.id)
                    other.session = moved
                    send(other, IdentityMessage(target.id, s.secrets.getValue(target.id), moved.isHost))
                }
            }
            "removePlayer" -> {
                val id = msg.str("playerId") ?: return
                if (id == s.hostId) return
                dropSeat(id)
                // Removal must mean removed: the seat's connections are told and
                // closed, and the close code stops them rejoining as someone new.
                for (other in peers.toList()) {
                    if (other.session?.playerId != id) continue
                    send(other, ErrorMessage("The host removed you from the room."))
                    other.close(RoomClose.REMOVED, "removed by host")
                }
            }

            /* ---- music ---- */
            "nominateGenres" -> {
                // The phone has no curated genres to look up, so only whole options count.
                val options = (msg["options"] as? JsonArray).orEmpty().mapNotNull { option(it) }
                val seen = HashSet<String>()
                s.genreOptions = options.filter { seen.add(it.id) }.take(4)
                s.votes.clear()
                s.voteClosed = false
                s.chosenGenre = null
                s.phase = Phase.GENRE
            }
            "vote" -> {
                if (s.phase != Phase.GENRE || s.voteClosed) return
                val genreId = msg.str("genreId") ?: return
                if (s.genreOptions.none { it.id == genreId }) return
                s.votes[session.playerId] = genreId
            }
            "closeVote" -> s.voteClosed = true
            "chooseGenre" -> {
                // The host's veto: they settle it regardless of the tally.
                s.chosenGenre = option(msg["option"]) ?: return
                s.voteClosed = true
            }

            /* ---- play ---- */
            "setRoundCount" -> {
                // Not once a game has songs: lowering it mid-game left a round
                // playing past the end it now had.
                if (s.phase == Phase.ROUND || s.phase == Phase.REVEAL || s.queue.isNotEmpty()) return
                s.roundCount = clampRounds(msg.num("count"))
            }
            "start" -> {
                // Not mid-game: a second Play landing after the first song is up
                // would clear the queue under it.
                if (s.chosenGenre == null || s.phase == Phase.LOADING || s.phase == Phase.ROUND || s.phase == Phase.REVEAL) return
                // The phone now cues the first song; show everyone that.
                s.phase = Phase.LOADING
                s.error = null
                s.queue.clear()
                s.queueEnded = false
                s.round = null
                s.pendingIndex = 0
            }
            "play" -> {
                val clip = s.round?.clip ?: return
                if (clip.status == ClipStatus.ENDED) return
                clip.elapsedMs = elapsedNow(clip)
                clip.since = clock()
                clip.status = ClipStatus.PLAYING
                // The clock waits for the phone to hear the music, from the top
                // or carrying on: a player takes a moment to start either way,
                // and counting that as heard ran the countdown out early.
                clip.starting = if (msg.truthy("awaitSound")) true else null
            }
            "pause" -> {
                if (s.round == null) return
                freezeClip()
            }
            "diag" -> {
                log("playback ${msg.str("event")?.take(40)} ${msg["detail"]}".take(400))
                return
            }
            "clipStarted" -> {
                // Sound has actually started; the clock runs from here. Only a clip
                // still waiting for sound takes it, and only the take it names.
                val round = s.round ?: return
                if (staleTake(round, msg)) return
                val clip = round.clip
                if (clip.status != ClipStatus.PLAYING || clip.starting != true) return
                clip.since = clock()
                clip.starting = null
            }
            "clipEnded" -> {
                // Only a running clip can run out, and only the take the report names.
                val round = s.round ?: return
                if (staleTake(round, msg)) return
                val clip = round.clip
                if (clip.status != ClipStatus.PLAYING) return
                clip.elapsedMs = clip.limitMs
                clip.since = clock()
                clip.status = ClipStatus.ENDED
                clip.starting = null
            }
            "extend" -> {
                val round = s.round ?: return
                if (isLastRung(round.stage)) return
                if (msg.containsKey("from") && msg.num("from") != round.stage.toDouble()) return
                round.stage += 1
                round.take = 0
                round.clip = cuedClip(round.stage)
            }
            "setStage" -> {
                // Skip ahead to a longer clue. Forward only: dropping back would
                // raise the prize after the room had already heard more of the song.
                val round = s.round ?: return
                val raw = msg.num("stage") ?: return
                if (!raw.isFinite()) return
                val stage = kotlin.math.floor(raw).toInt()
                if (stage <= round.stage || stage >= LADDER.size) return
                round.stage = stage
                round.take = 0
                round.clip = cuedClip(stage)
            }
            "skipIntro" -> {
                // Past an intro that's talking or noise: the clue starts further
                // into the song, same length and same prize, and plays again
                // from there. Misses stand, as with a replay.
                val round = s.round ?: return
                val next = if (msg.truthy("reset")) 0L else round.skipMs + ((msg.num("byMs") ?: SKIP_STEP_MS.toDouble()).toLong())
                val skip = next.coerceIn(0, SKIP_MAX_MS)
                if (skip == round.skipMs) return
                round.skipMs = skip
                round.take += 1
                round.clip = cuedClip(round.stage)
            }
            "replay" -> {
                // The same clue again. The prize stays where it was, and so does
                // every miss: hearing it twice wins nobody back their points.
                val round = s.round ?: return
                round.take += 1
                round.clip = cuedClip(round.stage)
            }

            /* ---- guessing ---- */
            "buzz" -> {
                val round = s.round ?: return
                if (s.mode == Mode.ONE_PHONE || s.phase != Phase.ROUND) return
                if (round.winnerId != null) return
                // A miss costs points, not the song: whoever was wrong may buzz again.
                if (round.buzzes.any { it.playerId == session.playerId && it.verdict == Verdict.PENDING }) return
                // Not before the first note either: nobody can know a song they can't hear.
                if (round.clip.status != ClipStatus.PLAYING || round.clip.starting == true) return
                // The room knows the limit, so it closes the window itself rather
                // than take a buzz on a clue that ran out.
                if (elapsedNow(round.clip) >= round.clip.limitMs) {
                    round.clip.elapsedMs = round.clip.limitMs
                    round.clip.since = clock()
                    round.clip.status = ClipStatus.ENDED
                    return
                }
                val atMs = elapsedNow(round.clip)
                freezeClip()
                round.buzzes.add(Buzz(session.playerId, atMs, clock(), Verdict.PENDING))
                val who = s.players.find { it.id == session.playerId }
                broadcastRaw(BuzzMessage(session.playerId, who?.name ?: "Someone"))
            }
            "judge" -> {
                // Two buzzes can be pending at once, and a Right on each used to
                // pay out twice. One winner per song, as with award.
                val round = s.round ?: return
                val correct = msg.truthy("correct")
                if (s.phase != Phase.ROUND || (correct && round.winnerId != null)) return
                val playerId = msg.str("playerId") ?: return
                val buzz = round.buzzes.lastOrNull { it.playerId == playerId && it.verdict == Verdict.PENDING } ?: return
                buzz.verdict = if (correct) Verdict.CORRECT else Verdict.WRONG
                applyScore(playerId, correct)
            }
            "award" -> {
                // One winner per song. Earlier misses are no bar to it.
                val round = s.round ?: return
                if (s.phase != Phase.ROUND || round.winnerId != null) return
                applyScore(msg.str("playerId") ?: return, true)
            }
            "dock" -> {
                // A player can be wrong more than once a song, so a second dock no
                // longer proves a double-tap. Time does.
                if (s.round == null || s.phase != Phase.ROUND) return
                val playerId = msg.str("playerId") ?: return
                if (s.players.none { it.id == playerId }) return
                val now = clock()
                // "0 until": a phone whose clock was set back mustn't refuse every tap until it catches up.
                if (now - (docked[playerId] ?: 0L) in 0 until DOUBLE_TAP_MS) return
                docked[playerId] = now
                applyScore(playerId, false)
            }

            "undo" -> {
                // Takes back the last tap that scored: a -5 comes off, and an
                // award or "Nobody got it" goes back to the clue, for the host
                // to tap the right name. `of` is how many there were when the
                // host tapped, so a double-tap can't take back two.
                val round = s.round ?: return
                if (msg.containsKey("of") && msg.num("of") != round.scored.size.toDouble()) return
                val now = clock()
                if (now - undoneAt in 0 until UNDO_AGAIN_MS) return
                val last = round.scored.removeLastOrNull() ?: return
                undoneAt = now
                s.players.find { it.id == last.playerId }?.let { it.score -= last.points }
                if (last.points < 0 && last.playerId != null) {
                    val left = (round.misses[last.playerId] ?: 0) - 1
                    if (left > 0) round.misses[last.playerId] = left else round.misses.remove(last.playerId)
                    // Docking them again straight away is meant, not a double-tap.
                    docked.remove(last.playerId)
                } else {
                    round.winnerId = null
                    round.awarded = null
                    if (last.recorded) s.played.removeLastOrNull()
                    s.phase = Phase.ROUND
                }
            }

            /* ---- round flow ---- */
            "reveal" -> {
                if (s.round == null) return
                freezeClip()
                if (s.phase == Phase.ROUND) s.round?.scored?.add(Scored(null, 0, recorded = recordSong()))
                s.phase = Phase.REVEAL
            }
            "next" -> {
                // `index` is the song being left, so a double-tap cannot skip one unheard.
                val round = s.round ?: return
                if (msg.containsKey("index") && msg.num("index") != round.index.toDouble()) return
                recordUnrevealed()
                val next = round.index + 1
                val last = if (s.queueEnded) minOf(s.queue.size, s.roundCount) else s.roundCount
                when {
                    next >= last -> {
                        s.phase = Phase.FINISHED
                        s.round = null
                    }
                    next < s.queue.size -> {
                        s.round = newRound(next)
                        s.phase = Phase.ROUND
                    }
                    else -> {
                        // The phone hasn't cued it yet: wait for it.
                        s.round = null
                        s.pendingIndex = next
                        s.phase = Phase.LOADING
                    }
                }
            }
            "backToGenre" -> {
                // Abandon this music but keep the night going: same players, same scores.
                recordUnrevealed()
                s.phase = Phase.GENRE
                clearMusic()
            }
            "endGame" -> {
                // Stop short and crown whoever is ahead.
                recordUnrevealed()
                s.phase = Phase.FINISHED
                s.round = null
                s.pendingIndex = null
            }
            "restart" -> {
                // A game left for the lobby mid-way still happened: it's kept as it
                // stood. One that finished was kept when it did.
                recordUnrevealed()
                if (s.phase != Phase.FINISHED) keepNight(endedAt = s.played.lastOrNull()?.at ?: clock())
                s.played.clear()
                s.nightId = null
                s.nightStartedAt = null
                for (p in s.players) p.score = 0
                s.phase = Phase.LOBBY
                clearMusic()
            }
        }
    }

    /* ------------------------------------------------------------------ */

    private fun clearMusic() {
        val s = state
        s.round = null
        s.queue.clear()
        s.queueEnded = false
        s.pendingIndex = null
        s.genreOptions = emptyList()
        s.votes.clear()
        s.voteClosed = false
        s.chosenGenre = null
        s.error = null
    }

    private fun freezeClip() {
        val round = state.round ?: return
        if (round.clip.status != ClipStatus.PLAYING) return
        round.clip.elapsedMs = elapsedNow(round.clip)
        round.clip.since = clock()
        round.clip.status = ClipStatus.PAUSED
        round.clip.starting = null
    }

    private fun applyScore(playerId: String, correct: Boolean) {
        val round = state.round ?: return
        val player = state.players.find { it.id == playerId } ?: return
        if (correct) {
            val points = pointsAtStage(round.stage)
            player.score += points
            round.winnerId = playerId
            round.awarded = points
            freezeClip()
            round.scored += Scored(playerId, points, recorded = recordSong())
            state.phase = Phase.REVEAL
        } else {
            player.score += POINTS_WRONG
            round.scored += Scored(playerId, POINTS_WRONG)
            round.misses[playerId] = (round.misses[playerId] ?: 0) + 1
        }
    }

    /**
     * A song left without its answer, into the history, if anyone guessed
     * wrong on it: their points stand on the board, so the history must show why.
     */
    private fun recordUnrevealed() {
        val round = state.round ?: return
        if (state.phase == Phase.ROUND && round.misses.values.any { it > 0 }) recordSong(skipped = true)
    }

    /**
     * Forgotten from the history: if it's the game still going, its songs so
     * far go too, so finishing it later can't bring it back. Anything after
     * starts a new game in the history.
     */
    fun forgetNight(id: String) = change {
        val s = state
        if (s.nightId != id) return@change
        s.played.clear()
        s.nightId = null
        s.nightStartedAt = null
    }

    /** The song just revealed, or left, into this game's history. False if there was no song to keep. */
    private fun recordSong(skipped: Boolean = false): Boolean {
        val s = state
        val round = s.round ?: return false
        val track = s.queue.getOrNull(round.index) ?: return false
        if (s.nightId == null) {
            s.nightId = newId()
            s.nightStartedAt = clock()
        }
        fun nameOf(id: String) = s.players.find { it.id == id }?.name
        s.played += PlayedSong(
            name = track.name,
            artist = track.artist,
            album = track.album,
            year = track.year,
            music = s.chosenGenre?.label,
            winner = round.winnerId?.let(::nameOf),
            points = round.awarded,
            clueMs = clipMsAtStage(round.stage),
            misses = round.misses.mapNotNull { (id, n) -> nameOf(id)?.let { it to n } }.toMap(),
            at = clock(),
            skipped = skipped,
        )
        return true
    }

    /**
     * This game as it stands, to the history. Nothing before its first song is
     * a game. One left mid-way ended with its last song, not when the scores
     * were wiped, which may be much later.
     */
    private fun keepNight(endedAt: Long = clock()) {
        val s = state
        val id = s.nightId ?: return
        if (s.played.isEmpty()) return
        val night = Night(
            id = id,
            startedAt = s.nightStartedAt ?: s.played.first().at,
            endedAt = endedAt,
            players = s.players.sortedByDescending { it.score }.map { NightPlayer(it.name, it.score, host = it.id == s.hostId) },
            songs = s.played.toList(),
        )
        runCatching { onNight(night) }.onFailure { log("history save failed: $it") }
    }

    private fun cuedClip(stage: Int) = ClipState(ClipStatus.CUED, 0, clock(), clipMsAtStage(stage))

    private fun newRound(index: Int) =
        RoundState(index, 0, 0, cuedClip(0), mutableListOf(), mutableMapOf(), null, null)

    /** Elapsed clip time right now, clamped to this rung's limit. Silence before the first note doesn't count. */
    fun elapsedNow(clip: ClipState): Long {
        val raw = if (clip.status == ClipStatus.PLAYING && clip.starting != true) clip.elapsedMs + (clock() - clip.since) else clip.elapsedMs
        return raw.coerceIn(0, clip.limitMs)
    }

    /** Takes a seat out of the room, and out of everything that points at it. */
    private fun dropSeat(id: String) {
        val s = state
        s.players.removeAll { it.id == id }
        s.votes.remove(id)
        s.secrets.remove(id)
        s.leftAt.remove(id)
        s.round?.misses?.remove(id)
    }

    /**
     * Makes way in a full room by clearing the seat that has stood empty
     * longest: a guest's, on no points, with no buzz waiting on it. Roster
     * names, the host and anyone with points are never cleared.
     */
    private fun clearEmptySeat(): Boolean {
        val s = state
        val waiting = s.round?.buzzes?.filter { it.verdict == Verdict.PENDING }?.map { it.playerId }?.toSet().orEmpty()
        val ghost = s.players
            .filter { !it.connected && it.roster != true && it.score == 0 && it.id != s.hostId && it.id !in waiting }
            .minByOrNull { s.leftAt[it.id] ?: 0L } ?: return false
        dropSeat(ghost.id)
        return true
    }

    /* ------------------------------------------------------------------ */

    fun viewFor(session: Session): RoomView = synchronized(lock) {
        val s = state
        val isHost = s.hostId == session.playerId
        val round = s.round
        val track = round?.let { s.queue.getOrNull(it.index) }

        val voteCounts = LinkedHashMap<String, Int>()
        for (option in s.genreOptions) voteCounts[option.id] = 0
        for (genreId in s.votes.values) voteCounts[genreId]?.let { voteCounts[genreId] = it + 1 }

        val revealed = if (s.phase == Phase.REVEAL || s.phase == Phase.FINISHED) track else null
        RoomView(
            code = s.code,
            mode = s.mode,
            phase = s.phase,
            players = s.players,
            you = You(session.playerId, isHost),
            hostId = s.hostId ?: "",
            genreOptions = s.genreOptions,
            // Tallies are public; who voted for what never is.
            voteCounts = if (s.voteClosed || isHost) voteCounts else emptyMap(),
            yourVote = s.votes[session.playerId],
            votesIn = s.votes.size,
            voteClosed = s.voteClosed,
            chosenGenre = s.chosenGenre,
            round = round,
            // What the playlist actually yielded, once it has run out.
            totalRounds = if (s.queueEnded) minOf(s.queue.size, s.roundCount) else s.roundCount,
            roundCount = s.roundCount,
            // The host needs the answer in hand to judge; players must not see it.
            track = if (isHost) track else revealed,
            revealed = revealed,
            error = s.error,
            serverNow = clock(),
            songs = if (isHost && s.phase == Phase.FINISHED) s.played.toList() else null,
        )
    }

    private fun broadcast() {
        for (peer in peers.toList()) {
            val session = peer.session ?: continue
            send(peer, StateMessage(viewFor(session)))
        }
    }

    private fun broadcastRaw(msg: ServerMessage) {
        for (peer in peers.toList()) send(peer, msg)
    }

    private fun newSecret(): String =
        UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "")
}

/**
 * A clip report about some take other than the one now cued: it crossed a
 * replay, a new rung or the next song. A report that names no take is taken
 * as reports always were.
 */
private fun staleTake(round: RoundState, report: JsonObject): Boolean =
    (report.containsKey("index") && report.num("index") != round.index.toDouble()) ||
        (report.containsKey("stage") && report.num("stage") != round.stage.toDouble()) ||
        (report.containsKey("take") && report.num("take") != round.take.toDouble())

/** A whole music option from a message, trimmed to size, or null if it isn't one. */
private fun option(element: Any?): GenreOption? {
    val o = element as? JsonObject ?: return null
    val id = o.text("id")?.takeIf { it.isNotEmpty() } ?: return null
    val label = o.text("label")?.takeIf { it.isNotEmpty() } ?: return null
    return GenreOption(id.take(120), label.take(60), (o.text("emoji") ?: "🎵").take(8))
}

/* JSON reads as loose as the TypeScript room's: a wrong type is simply absent. */

private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.num(key: String): Double? =
    (this[key] as? JsonPrimitive)?.takeIf { !it.isString && it !is JsonNull }?.doubleOrNull

private fun JsonObject.bool(key: String): Boolean? =
    (this[key] as? JsonPrimitive)?.takeIf { !it.isString && it !is JsonNull }?.booleanOrNull

/** True as JavaScript's `if (x)` would have it: true, a non-zero number, a non-empty string. */
private fun JsonObject.truthy(key: String): Boolean {
    val p = this[key] as? JsonPrimitive ?: return this[key] != null && this[key] !is JsonNull
    if (p is JsonNull) return false
    if (p.isString) return p.content.isNotEmpty()
    p.booleanOrNull?.let { return it }
    p.doubleOrNull?.let { return it != 0.0 && !it.isNaN() }
    return false
}

/** Any non-null primitive as text, the way String(x) would have it. */
private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content
