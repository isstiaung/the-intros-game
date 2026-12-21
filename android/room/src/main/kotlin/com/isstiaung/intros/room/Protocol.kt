package com.isstiaung.intros.room

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/*
 * The room's state and wire protocol, field for field as in src/game/types.ts:
 * the web player page talks to this room exactly as it talked to the
 * Cloudflare one, so it must not be able to tell them apart.
 *
 * Fields that are optional there (`starting?`, `roster?`) default to null and
 * are left out of the JSON; fields that are `| null` there are always sent,
 * null included, since the page tests some of them with `=== null`.
 */

@Serializable
enum class Mode {
    @SerialName("one-phone") ONE_PHONE,
    @SerialName("buzzers") BUZZERS,
}

@Serializable
enum class Phase {
    @SerialName("lobby") LOBBY,
    /** The host picks the music (One Phone) or the room votes (Buzzers In). */
    @SerialName("genre") GENRE,
    /** Waiting for the host's phone to cue the next song. */
    @SerialName("loading") LOADING,
    /** Clip cued or playing, guesses live. */
    @SerialName("round") ROUND,
    /** Track shown, points settled. */
    @SerialName("reveal") REVEAL,
    @SerialName("finished") FINISHED,
}

@Serializable
enum class Verdict {
    @SerialName("pending") PENDING,
    @SerialName("correct") CORRECT,
    @SerialName("wrong") WRONG,
}

@Serializable
data class Player(
    val id: String,
    var name: String,
    var score: Int,
    /** False for roster names the host typed in One Phone mode that nobody has claimed. */
    var claimed: Boolean,
    var connected: Boolean,
    /**
     * Typed in by the host rather than joined from a phone. Stays true once a
     * phone claims it, so a phone gets one claim.
     */
    var roster: Boolean? = null,
)

@Serializable
data class Buzz(
    var playerId: String,
    /** Milliseconds into the clip when they hit it. */
    val atMs: Long,
    /** Epoch ms, used only to order buzzes that land in the same tick. */
    val at: Long,
    var verdict: Verdict,
)

/**
 * A song as the room knows it. On the phone `uri` names the cued song rather
 * than a Spotify track, and `artwork` is a path the phone serves, so a
 * player's browser can fetch it from the host's phone.
 */
@Serializable
data class Track(
    val id: String,
    val uri: String,
    val name: String,
    val artist: String,
    val album: String,
    val artwork: String?,
    val year: String?,
)

@Serializable
enum class ClipStatus {
    @SerialName("cued") CUED,
    @SerialName("playing") PLAYING,
    @SerialName("paused") PAUSED,
    @SerialName("ended") ENDED,
}

/** Authoritative clip clock. Every client derives its countdown from this. */
@Serializable
data class ClipState(
    var status: ClipStatus,
    /** Milliseconds already elapsed as of `since`. */
    var elapsedMs: Long,
    /** Epoch ms when the status last changed. */
    var since: Long,
    /** Hard stop for this rung of the ladder. */
    val limitMs: Long,
    /**
     * Playing from the top, but no sound yet. The clock holds and the buzzers
     * stay shut until the host's phone hears the first note.
     */
    var starting: Boolean? = null,
)

@Serializable
data class GenreOption(
    val id: String,
    val label: String,
    val emoji: String,
)

/** One tap that scored this round, kept so the host can take it back. */
@Serializable
data class Scored(
    /** Who it was for, or null for "Nobody got it". */
    val playerId: String?,
    val points: Int,
    /** It ended the song and put it in the history, so undoing it takes that out again. */
    val recorded: Boolean = false,
)

@Serializable
data class RoundState(
    val index: Int,
    var stage: Int,
    /** Bumped by a replay, so playback restarts rather than resuming. */
    var take: Int,
    var clip: ClipState,
    val buzzes: MutableList<Buzz>,
    /** Wrong guesses this round, by player. Each costs points but shuts nobody out. */
    val misses: MutableMap<String, Int>,
    var winnerId: String?,
    var awarded: Int?,
    /**
     * How far into the song the clue starts, past an intro that's talking or
     * noise rather than the song. The host moves it on; the prize stays.
     */
    var skipMs: Long = 0,
    /** The taps that scored this round, newest last. They go with the round: Next settles them. */
    val scored: MutableList<Scored> = mutableListOf(),
)

@Serializable
data class You(val id: String, val isHost: Boolean)

/** What a client is sent. The track is withheld from players until the reveal. */
@Serializable
data class RoomView(
    val code: String,
    val mode: Mode,
    val phase: Phase,
    val players: List<Player>,
    val you: You,
    val hostId: String,
    val genreOptions: List<GenreOption>,
    /** Tallies only, until the vote closes. Nobody sees who voted for what. */
    val voteCounts: Map<String, Int>,
    val yourVote: String?,
    val votesIn: Int,
    val voteClosed: Boolean,
    val chosenGenre: GenreOption?,
    val round: RoundState?,
    val totalRounds: Int,
    /** How many songs the host lined up for this game. */
    val roundCount: Int,
    /** Populated for the host always; for players only once revealed. */
    val track: Track?,
    /** Set on reveal so players can see what they missed. */
    val revealed: Track?,
    val error: String?,
    val serverNow: Long,
    /** Every song of the night, once it's over, for the host's awards. */
    val songs: List<PlayedSong>? = null,
)

/* ---- server → client ---- */

@Serializable
sealed interface ServerMessage

@Serializable
@SerialName("state")
data class StateMessage(val view: RoomView) : ServerMessage

@Serializable
@SerialName("pong")
data class PongMessage(val sent: Double, val now: Long) : ServerMessage

@Serializable
@SerialName("buzz")
data class BuzzMessage(val playerId: String, val name: String) : ServerMessage

/** Sent only to the socket it belongs to. The secret appears in no view. */
@Serializable
@SerialName("identity")
data class IdentityMessage(val playerId: String, val secret: String, val isHost: Boolean) : ServerMessage

/** `code` says what the client can do about it: "name-taken" means pick another name and join again. */
@Serializable
@SerialName("error")
data class ErrorMessage(val message: String, val code: String? = null) : ServerMessage

/** The JSON the web client expects: `t` names the message, absent optionals stay absent. */
val wire: Json = Json {
    classDiscriminator = "t"
    encodeDefaults = false
    explicitNulls = true
    ignoreUnknownKeys = true
}

fun ServerMessage.toWire(): String = wire.encodeToString(ServerMessage.serializer(), this)
