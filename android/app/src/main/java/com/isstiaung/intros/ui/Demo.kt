package com.isstiaung.intros.ui

import com.isstiaung.intros.MusicStatus
import com.isstiaung.intros.room.ClipState
import com.isstiaung.intros.room.ClipStatus
import com.isstiaung.intros.room.Mode
import com.isstiaung.intros.room.Phase
import com.isstiaung.intros.room.Player
import com.isstiaung.intros.room.RoomView
import com.isstiaung.intros.room.RoundState
import com.isstiaung.intros.room.Track
import com.isstiaung.intros.room.You
import com.isstiaung.intros.room.clipMsAtStage
import com.isstiaung.intros.room.pointsAtStage

/**
 * Made-up rooms for checking the screens by eye, on a debug build only:
 * `adb shell am start -n com.isstiaung.intros/.MainActivity --es demo round-playing`.
 * Nothing here touches the real room or the music.
 */
data class Demo(val view: RoomView, val music: MusicStatus, val hostPlays: Boolean = true, val stopOpen: Boolean = false)

val DEMOS = listOf(
    "lobby", "lobby-quizmaster", "music", "loading", "round-cued", "round-playing", "round-starting",
    "round-paused", "round-ended", "round-skip", "round-problem", "round-quizmaster", "reveal", "reveal-nobody",
    "finished", "stop",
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
    fun view(phase: Phase, round: RoundState? = null, list: List<Player> = players, error: String? = null) = RoomView(
        code = "DEMO", mode = Mode.ONE_PHONE, phase = phase, players = list, you = You("h", true), hostId = "h",
        genreOptions = emptyList(), voteCounts = emptyMap(), yourVote = null, votesIn = 0, voteClosed = false,
        chosenGenre = null, round = round, totalRounds = 10, roundCount = 10,
        track = if (round != null) track else null, revealed = if (phase == Phase.REVEAL) track else null,
        error = error, serverNow = now,
    )
    val music = MusicStatus(player = "Spotify")
    return when (name) {
        "lobby" -> Demo(view(Phase.LOBBY, list = players.map { it.copy(score = 0) }), music)
        "lobby-quizmaster" -> Demo(view(Phase.LOBBY, list = players.map { it.copy(score = 0) }), music, hostPlays = false)
        "music" -> Demo(view(Phase.GENRE), music)
        "loading" -> Demo(view(Phase.LOADING), music.copy(cueing = true))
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
        "reveal" -> Demo(view(Phase.REVEAL, round(clip(ClipStatus.PAUSED, 2100, stage = 1), stage = 1, winner = "d")), music)
        "reveal-nobody" -> Demo(view(Phase.REVEAL, round(clip(ClipStatus.PAUSED, 2100))), music)
        "finished" -> Demo(view(Phase.FINISHED), music)
        "stop" -> Demo(view(Phase.ROUND, round(clip(ClipStatus.CUED, 0))), music, stopOpen = true)
        else -> null
    }
}
