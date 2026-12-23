package com.isstiaung.intros.ui

import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.room.Night
import com.isstiaung.intros.room.PlayedSong
import com.isstiaung.intros.room.Player
import com.isstiaung.intros.room.headline
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Every game the phone has run, newest first: when, who won, the board it
 * ended on, and, a tap away, every song and who got it. Kept on the phone only.
 */
@Composable
fun HistoryScreen(games: List<Night>, onForget: (String) -> Unit, onDone: () -> Unit) {
    BackHandler(onBack = onDone)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Eyebrow("History")
        Text(
            if (games.isEmpty()) {
                "Nothing yet. Every game you play lands here: who won, every song, and who got it."
            } else {
                "${games.size} ${if (games.size == 1) "game" else "games"}, newest first. Tap one for its songs."
            },
            style = Muted,
        )
    }
    // Thirty at a time: years of games all at once took a while to draw.
    var showing by remember { mutableIntStateOf(PAGE) }
    for (game in games.take(showing)) key(game.id) { GameCard(game) { onForget(game.id) } }
    if (games.size > showing) {
        Btn("Show ${minOf(PAGE, games.size - showing)} older", { showing += PAGE }, Modifier.fillMaxWidth(), kind = Kind.GHOST)
    }
    Btn("Done", onDone, Modifier.fillMaxWidth(), kind = Kind.GO, big = true)
}

@Composable
private fun GameCard(game: Night, onForget: () -> Unit) {
    val context = LocalContext.current
    var open by remember { mutableStateOf(false) }
    var forgetting by remember { mutableStateOf(false) }
    val apps = game.songs.mapNotNull { it.music }.distinct()
    val summary = listOfNotNull(
        "${game.songs.size} ${if (game.songs.size == 1) "song" else "songs"}",
        apps.joinToString(" & ").ifEmpty { null },
        game.quizmaster?.let { if (it == "Host") "quizmaster game" else "$it ran it" },
    ).joinToString(" · ")

    Panel(Modifier.enter()) {
        Row(
            Modifier.fillMaxWidth().clickable(remember { MutableInteractionSource() }, indication = null) { open = !open },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Eyebrow(whenPlayed(context, game.endedAt))
                Text(game.headline().uppercase(), style = TextStyle(fontFamily = BungeeFont, fontSize = 22.sp, lineHeight = 25.sp, color = Sun))
                Text(summary, style = Tiny)
            }
            Text(if (open) "−" else "+", style = TextStyle(fontFamily = BungeeFont, fontSize = 22.sp, color = Dim))
        }
        // The board as it ended, ranked, the host starred as on the night.
        Scoreboard(
            game.players.mapIndexed { i, p -> Player(if (p.host) HOST else "$i", p.name, p.score, claimed = true, connected = true) },
            HOST,
            chips = false,
        )
        if (open) {
            Column(Modifier.enter(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Eyebrow("The songs")
                game.songs.forEachIndexed { i, song -> SongRow(i + 1, song) }
                if (!forgetting) {
                    Btn("Forget this game", { forgetting = true }, kind = Kind.GHOST, small = true)
                } else {
                    Text("Forget this game for good?", style = Body)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Btn("Forget it", onForget, kind = Kind.HOT, small = true)
                        Btn("Keep it", { forgetting = false }, kind = Kind.GHOST, small = true)
                    }
                }
            }
        }
    }
}

/** One song: its number in the game, what it was, and how it went. */
@Composable
private fun SongRow(n: Int, song: PlayedSong) {
    val seconds = "${song.clueMs / 1000}s"
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("$n", Modifier.width(22.dp), style = TextStyle(fontFamily = MonoFont, fontSize = 13.sp, lineHeight = 20.sp, color = Dim))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(song.name, style = TextStyle(fontFamily = GroteskFont, fontWeight = FontWeight.Bold, fontSize = 15.sp, lineHeight = 20.sp, color = Bone))
            Text(song.artist, style = Tiny.copy(color = Sun))
            Text(
                buildAnnotatedString {
                    if (song.winner != null) {
                        withStyle(SpanStyle(color = Volt, fontWeight = FontWeight.Bold)) { append(song.winner) }
                        append(" got it at $seconds")
                        song.points?.let { append(" · +$it") }
                    } else {
                        // Left without its answer: nobody failed to get it.
                        append(if (song.skipped) "Skipped, $seconds in" else "Nobody got it, $seconds in")
                    }
                    if (song.misses.isNotEmpty()) {
                        append(" · ")
                        withStyle(SpanStyle(color = Shock)) {
                            append("✗ ")
                            append(song.misses.entries.joinToString(", ") { (who, times) -> if (times > 1) "$who ×$times" else who })
                        }
                    }
                },
                style = Tiny,
            )
        }
    }
}

private const val PAGE = 30

/** The host's tab in a kept game, starred. */
private const val HOST = "host"

/** "Sat 25 Oct, 9:14 pm", with the year only when it isn't this one; the phone's own 12- or 24-hour clock. */
private fun whenPlayed(context: android.content.Context, at: Long): String {
    val then = Calendar.getInstance().apply { timeInMillis = at }
    val thisYear = then.get(Calendar.YEAR) == Calendar.getInstance().get(Calendar.YEAR)
    val day = DateFormat.format(DateFormat.getBestDateTimePattern(Locale.getDefault(), if (thisYear) "EEEdMMM" else "EEEdMMMyyyy"), at)
    return "$day, ${DateFormat.getTimeFormat(context).format(Date(at))}"
}
