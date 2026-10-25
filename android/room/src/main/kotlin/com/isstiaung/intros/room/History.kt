package com.isstiaung.intros.room

import kotlinx.serialization.Serializable

/**
 * A game for the history: from the scores starting at nothing to the last
 * time it finished. "Another round, same scores" carries on the same game,
 * so the history shows the board the finished screen did.
 */
@Serializable
data class Night(
    val id: String,
    val startedAt: Long,
    val endedAt: Long,
    /** Everyone on the board as it ended, highest first. */
    val players: List<NightPlayer>,
    val songs: List<PlayedSong>,
    /** The host, when they ran the game rather than played: they're not on the board. */
    val quizmaster: String? = null,
)

@Serializable
data class NightPlayer(val name: String, val score: Int, val host: Boolean = false)

/** One song as it went: who got it, on which rung, and who guessed wrong. */
@Serializable
data class PlayedSong(
    val name: String,
    val artist: String,
    val album: String = "",
    val year: String? = null,
    /** The music app it played through. */
    val music: String? = null,
    val winner: String? = null,
    val points: Int? = null,
    /** How long the clue had got by the time it was named, or given up on. */
    val clueMs: Long,
    /** Wrong guesses, by name. */
    val misses: Map<String, Int> = emptyMap(),
    val at: Long,
    /**
     * Left without its answer (skipped, or the game stopped mid-song). Kept
     * only when someone guessed wrong, since those points stand on the board.
     */
    val skipped: Boolean = false,
)

/** The board a game ended on, for its headline: the same rule as the finished screen. */
fun Night.headline(): String =
    winnerHeadline(players.mapIndexed { i, p -> Player("$i", p.name, p.score, claimed = true, connected = false) })
