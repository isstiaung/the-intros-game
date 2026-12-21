package com.isstiaung.intros.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import com.isstiaung.intros.Hub
import com.isstiaung.intros.room.Award
import com.isstiaung.intros.room.Player
import com.isstiaung.intros.room.awards
import kotlinx.coroutines.launch
import com.isstiaung.intros.room.RoomView
import com.isstiaung.intros.room.winnerHeadline
import kotlin.math.cos
import kotlin.math.sin

/** The end of a game: the winner lands, confetti flies, and the night goes on or starts over. */
@Composable
fun FinishedScreen(hub: Hub, view: RoomView, hostPlays: Boolean) {
    val board = view.board(hostPlays)
    val prizes = remember(board, view.songs) { awards(board.map { it.name }, view.songs.orEmpty()) }
    var wiping by remember { mutableStateOf(false) }
    BackHandler(enabled = wiping) { wiping = false }
    Panel(Modifier.enter()) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Eyebrow("That’s the lot")
            Text(
                winnerHeadline(board).uppercase(),
                modifier = Modifier.slam(),
                style = TextStyle(fontFamily = BungeeFont, fontSize = 34.sp, lineHeight = 36.sp, color = Sun, textAlign = TextAlign.Center),
            )
        }
        // Under the centred headline, the board is centred too.
        Scoreboard(board, view.hostId, center = true)
        view.error?.let { Notice { Text(it, style = Body) } }
        ShareResults(board, prizes, Modifier.align(Alignment.CenterHorizontally))
    }
    if (prizes.isNotEmpty()) {
        Panel(Modifier.enter()) {
            Eyebrow("Tonight’s awards")
            for (prize in prizes) AwardRow(prize)
        }
    }
    Panel(Modifier.enter()) {
        Btn("Another round, same scores", { hub.host.say("backToGenre") }, Modifier.fillMaxWidth(), kind = Kind.GO, big = true)
        if (!wiping) {
            Btn("Start over", { wiping = true }, Modifier.align(Alignment.CenterHorizontally), kind = Kind.GHOST)
        } else {
            Column(Modifier.enter().fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Wipe everyone’s scores and start the night over?", style = Body, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                Btn("Yes, wipe them", { hub.host.say("restart") }, Modifier.fillMaxWidth(), kind = Kind.HOT)
                Btn("Keep the scores", { wiping = false }, Modifier.fillMaxWidth(), kind = Kind.GHOST)
            }
        }
    }
}

/** One award: what it's for, who won it, and how. */
@Composable
private fun AwardRow(award: Award) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Eyebrow(award.title, color = Volt)
        Text(award.who, style = TextStyle(fontFamily = BungeeFont, fontSize = 19.sp, lineHeight = 22.sp, color = Bone))
        Text(award.why, style = Muted)
    }
}

/** Makes the picture of the night and hands it to the phone's share sheet. */
@Composable
private fun ShareResults(board: List<Player>, prizes: List<Award>, modifier: Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    Btn("Share the result", {
        busy = true
        scope.launch {
            shareResults(context, board, prizes)
            busy = false
        }
    }, modifier, kind = Kind.GOLD, enabled = !busy)
}

/**
 * The web's confetti: 36 dots in pink, teal and yellow, ink-edged, bursting
 * from the top of the screen and falling away over a second and a half.
 * Placed the same every time, as the web's are, and skipped for reduced motion.
 */
@Composable
fun Confetti(key: Any?) {
    if (reducedMotion()) return
    val t = remember(key) { Animatable(0f) }
    LaunchedEffect(key) { t.animateTo(1f, tween(1700, easing = LinearEasing)) }
    if (t.value >= 1f) return
    val pieces = remember {
        List(36) { i ->
            val angle = Math.toRadians(-160.0 + (i * 137.5) % 140.0 + 10.0)
            Triple(angle, 0.55f + ((i * 53) % 45) / 100f, i)
        }
    }
    val colors = listOf(Shock, Volt, Sun)
    Canvas(Modifier.fillMaxSize()) {
        val origin = Offset(size.width / 2, 72.dp.toPx())
        for ((angle, speed, i) in pieces) {
            val delay = (i % 5) * 0.04f
            val p = ((t.value - delay) / (1f - delay)).coerceIn(0f, 1f)
            if (p <= 0f) continue
            val reach = size.width * 0.75f * speed
            val x = origin.x + cos(angle).toFloat() * reach * p
            val y = origin.y + sin(angle).toFloat() * reach * p * 0.6f + size.height * 0.55f * p * p
            val r = (4 + (i * 7) % 5).dp.toPx()
            val fade = if (p > 0.75f) (1f - p) / 0.25f else 1f
            drawCircle(colors[i % 3].copy(alpha = fade), r, Offset(x, y))
            drawCircle(Ink.copy(alpha = fade), r, Offset(x, y), style = Stroke(2.dp.toPx()))
        }
    }
}
