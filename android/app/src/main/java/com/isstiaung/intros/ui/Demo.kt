package com.isstiaung.intros.ui

import com.isstiaung.intros.MusicStatus
import com.isstiaung.intros.room.ClipState
import com.isstiaung.intros.room.ClipStatus
import com.isstiaung.intros.room.Mode
import com.isstiaung.intros.room.Night
import com.isstiaung.intros.room.NightPlayer
import com.isstiaung.intros.room.PlayedSong
import com.isstiaung.intros.room.Phase
import com.isstiaung.intros.room.Player
import com.isstiaung.intros.room.RoomView
import com.isstiaung.intros.room.RoundState
import com.isstiaung.intros.room.Scored
import com.isstiaung.intros.room.Track
import com.isstiaung.intros.room.You
import com.isstiaung.intros.room.clipMsAtStage
import com.isstiaung.intros.room.pointsAtStage

/**
 * Made-up rooms for checking the screens by eye, on a debug build only:
 * `adb shell am start -n com.isstiaung.intros/.MainActivity --es demo round-playing`.
 * Taps do nothing while one shows (Hub.demoing): not the real room, the music or the prefs.
 */
data class Demo(
    val view: RoomView,
    val music: MusicStatus,
    val hostPlays: Boolean = true,
    val stopOpen: Boolean = false,
    val games: List<Night>? = null,
)

val DEMOS = listOf(
    "lobby", "lobby-quizmaster", "music", "loading", "loading-ad", "round-cued", "round-playing", "round-starting",
    "round-paused", "round-ended", "round-skip", "round-problem", "round-quizmaster", "reveal", "reveal-nobody",
    "round-undo", "finished", "finished-crowd", "stop", "history",
)

fun demo(name: String): Demo? {
    val now = System.currentTimeMillis()
    val host = Player("h", "Tarun", 0, claimed = true, connected = true)
    val players = listOf(
        host,
        Player("r", "Meera", 10, claimed = false, connected = false, roster = true),
        Player("d", "Dave", 15, claimed = false, connected = false, roster = true),
        Player("p", "Priya", -5, claimed = false, connected = false, roster = true),
    )
    val track = Track("song-0", "device:Spotify", "Bitter Sweet Symphony", "The Verve", "Urban Hymns", null, "1997")
    fun clip(status: ClipStatus, elapsed: Long, stage: Int = 0, starting: Boolean = false) =
        ClipState(status, elapsed, if (status == ClipStatus.PLAYING) now - 400 else now, clipMsAtStage(stage), if (starting) true else null)
    fun round(clip: ClipState, stage: Int = 0, misses: Map<String, Int> = emptyMap(), skip: Long = 0, winner: String? = null) =
        RoundState(2, stage, 0, clip, mutableListOf(), misses.toMutableMap(), winner, winner?.let { pointsAtStage(stage) }, skip)
    fun view(phase: Phase, round: RoundState? = null, list: List<Player> = players, error: String? = null, songs: List<PlayedSong>? = null) = RoomView(
        code = "DEMO", mode = Mode.ONE_PHONE, phase = phase, players = list, you = You("h", true), hostId = "h",
        genreOptions = emptyList(), voteCounts = emptyMap(), yourVote = null, votesIn = 0, voteClosed = false,
        chosenGenre = null, round = round, totalRounds = 10, roundCount = 10,
        track = if (round != null) track else null, revealed = if (phase == Phase.REVEAL) track else null,
        error = error, serverNow = now, songs = songs,
    )
    val music = MusicStatus(player = "Spotify")
    return when (name) {
        "lobby" -> Demo(view(Phase.LOBBY, list = players.map { it.copy(score = 0) }), music)
        "lobby-quizmaster" -> Demo(view(Phase.LOBBY, list = players.map { it.copy(score = 0) }), music, hostPlays = false)
        "music" -> Demo(view(Phase.GENRE), music)
        "loading" -> Demo(view(Phase.LOADING), music.copy(cueing = true))
        "loading-ad" -> Demo(view(Phase.LOADING), music.copy(cueing = true, adBreak = "Advertisement", adEndsAt = now + 23_000))
        "round-cued" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.CUED, 0))), music)
        "round-playing" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.PLAYING, 1200))), music)
        "round-starting" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.PLAYING, 0, starting = true))), music)
        "round-paused" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.PAUSED, 1500), misses = mapOf("p" to 2))), music)
        "round-ended" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.ENDED, 5000, stage = 1), stage = 1)), music)
        "round-skip" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.CUED, 0), skip = 10_000)), music)
        "round-problem" -> Demo(
            view(Phase.ROUND, round(clip(ClipStatus.PAUSED, 800))),
            music.copy(problem = "The music app says it's playing, but nothing came out. Skip this song?"),
        )
        "round-quizmaster" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.CUED, 0))), music, hostPlays = false)
        "round-undo" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.PAUSED, 1500), misses = mapOf("p" to 1)).apply { scored += Scored("p", -5) }), music)
        "reveal" -> Demo(
            view(Phase.REVEAL, round(clip(ClipStatus.PAUSED, 2100, stage = 1), stage = 1, winner = "d").apply { scored += Scored("d", 10, recorded = true) }),
            music,
        )
        "reveal-nobody" -> Demo(view(Phase.REVEAL, round(clip(ClipStatus.PAUSED, 2100)).apply { scored += Scored(null, 0, recorded = true) }), music)
        "finished" -> Demo(view(Phase.FINISHED, songs = demoNight(now)), music)
        // A full board, a tie and the longest names there can be, for the results picture.
        "finished-crowd" -> Demo(
            view(
                Phase.FINISHED, songs = demoNight(now),
                list = players.map { if (it.id == "r") it.copy(score = 15) else it } + List(8) { i ->
                    Player("x$i", if (i == 0) "Wilhelmina-Grace" else "Player ${i + 5}", 12 - i * 3, claimed = false, connected = false, roster = true)
                },
            ),
            music,
        )
        "stop" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.CUED, 0))), music, stopOpen = true)
        "history" -> Demo(view(Phase.LOBBY), music, games = demoGames(now))
        else -> null
    }
}

/** A made-up night that wins every award. */
private fun demoNight(now: Long): List<PlayedSong> {
    fun song(name: String, artist: String, winner: String?, clueMs: Long, misses: Map<String, Int> = emptyMap()) =
        PlayedSong(name, artist, winner = winner, clueMs = clueMs, misses = misses, at = now)
    return listOf(
        song("Bitter Sweet Symphony", "The Verve", "Dave", 3_000),
        song("Song 2", "Blur", "Dave", 3_000, mapOf("Priya" to 2)),
        song("Wonderwall", "Oasis", "Dave", 5_000, mapOf("Dave" to 1)),
        song("Common People", "Pulp", null, 30_000, mapOf("Tarun" to 1, "Priya" to 2)),
        song("Parklife", "Blur", "Meera", 15_000),
        song("Disco 2000", "Pulp", "Meera", 30_000),
    )
}

/** Two made-up games for the History screen: one played, one run by a quizmaster. */
private fun demoGames(now: Long): List<Night> {
    val day = 24 * 60 * 60 * 1000L
    fun song(name: String, artist: String, winner: String?, points: Int?, clueMs: Long, misses: Map<String, Int> = emptyMap()) =
        PlayedSong(name, artist, music = "Spotify", winner = winner, points = points, clueMs = clueMs, misses = misses, at = now)
    return listOf(
        Night(
            "a", now - 2 * 60 * 60 * 1000L, now - 60 * 60 * 1000L,
            listOf(NightPlayer("Dave", 32), NightPlayer("Meera", 25), NightPlayer("Tarun", 10, host = true), NightPlayer("Priya", -5)),
            listOf(
                song("Bitter Sweet Symphony", "The Verve", "Dave", 10, 5_000, mapOf("Priya" to 2)),
                song("Wonderwall", "Oasis", "Meera", 15, 3_000),
                song("Common People", "Pulp", null, null, 30_000, mapOf("Tarun" to 1, "Dave" to 1)),
                song("Song 2", "Blur", "Dave", 15, 3_000),
            ),
        ),
        Night(
            "b", now - 8 * day, now - 8 * day + 3_000_000,
            listOf(NightPlayer("Priya", 22), NightPlayer("Meera", 22)),
            listOf(song("Parklife", "Blur", "Priya", 7, 10_000), song("Disco 2000", "Pulp", "Meera", 7, 10_000)),
            quizmaster = "Tarun",
        ),
    )
}
