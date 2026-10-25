package com.isstiaung.intros.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.room.ClipState
import com.isstiaung.intros.room.ClipStatus

/**
 * Elapsed clue time on the room's clock. The room runs in this process, so
 * its clock and this one are the same: no offset to estimate. Still while
 * the clip waits for its first note, so the countdown starts with the music.
 */
fun elapsedOf(clip: ClipState, now: Long): Long {
    val raw = if (clip.status == ClipStatus.PLAYING && clip.starting != true) clip.elapsedMs + (now - clip.since) else clip.elapsedMs
    return raw.coerceIn(0, clip.limitMs)
}

/** The wall clock, updated every frame while shown. */
@Composable
fun frameClock(): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) withFrameMillis { now = System.currentTimeMillis() }
    }
    return now
}

/** As the web reads it: whole seconds while ten or more are left, then tenths. */
fun readout(remainingMs: Long): String =
    if (remainingMs >= 10_000) "${(remainingMs + 999) / 1000}" else "%.1f".format(remainingMs / 1000.0)

private val Groove = Color(0xFF05010D)
private val GrooveLight = Color(0xFF241043)

/** The disc's angle: a turn every 2.4 seconds while it plays, still otherwise. */
@Composable
private fun spinAngle(spinning: Boolean): Float {
    var angle by remember { mutableFloatStateOf(0f) }
    val still = reducedMotion()
    LaunchedEffect(spinning, still) {
        if (!spinning || still) return@LaunchedEffect
        var last = 0L
        while (true) withFrameMillis { t ->
            if (last != 0L) angle = (angle + (t - last) * 360f / 2400f) % 360f
            last = t
        }
    }
    return angle
}

/** The record itself: grooves, a 3px rim, a soft drop under it. */
private fun DrawScope.disc(center: Offset, radius: Float, angle: Float) {
    drawCircle(Color.Black.copy(alpha = 0.45f), radius * 1.04f, center + Offset(0f, radius * 0.07f))
    rotate(angle, center) {
        drawCircle(Groove, radius, center)
        val band = 2.dp.toPx()
        var r = radius - band
        var light = true
        while (r > radius * 0.5f) {
            if (light) drawCircle(GrooveLight, r, center, style = Stroke(band * 0.9f))
            light = !light
            r -= band
        }
        // A highlight across the grooves, so the turning shows.
        drawLine(Color(0xFF3A1E6B), Offset(center.x, center.y - radius * 0.95f), Offset(center.x, center.y - radius * 0.55f), radius * 0.03f, StrokeCap.Round)
        drawCircle(Groove, radius, center, style = Stroke(3.dp.toPx()))
    }
}

/**
 * The round's clock, as on the web: the record, a ring that closes as the
 * clue runs out, and the count on the label. The label is yellow while cued
 * or paused, breathes yellow-teal while waiting for the first note, turns
 * teal as the clue plays and pink when time's up; the ring follows.
 */
@Composable
fun RecordClock(clip: ClipState, now: Long, modifier: Modifier = Modifier) {
    val elapsed = elapsedOf(clip, now)
    val starting = clip.status == ClipStatus.PLAYING && clip.starting == true
    val playing = clip.status == ClipStatus.PLAYING && !starting
    val ended = clip.status == ClipStatus.ENDED
    val angle = spinAngle(playing)
    val still = reducedMotion()
    val breathe by rememberInfiniteTransition(label = "cue").animateFloat(
        0f, 1f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "cue",
    )
    val label = when {
        ended -> Shock
        starting -> if (still) Sun else lerp(Sun, Volt, breathe)
        playing -> Volt
        else -> Sun
    }
    val ring = when {
        ended -> Shock
        playing || starting -> Volt
        else -> Sun
    }
    val progress = if (ended) 1f else elapsed.toFloat() / clip.limitMs
    val count = if (ended) "0.0" else readout(clip.limitMs - elapsed)
    val sub = when {
        ended -> "time"
        starting -> "cueing"
        else -> "seconds"
    }

    Box(modifier.aspectRatio(1f), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val s = size.minDimension
            val c = center
            val ringR = s * 0.46f
            val stroke = s * 0.06f
            drawCircle(Bone.copy(alpha = 0.18f), ringR, c, style = Stroke(stroke))
            if (progress > 0f) {
                drawArc(
                    ring, -90f, 360f * progress.coerceIn(0f, 1f), false,
                    topLeft = Offset(c.x - ringR, c.y - ringR), size = Size(ringR * 2, ringR * 2),
                    style = Stroke(stroke, cap = StrokeCap.Round),
                )
            }
            disc(c, s * 0.39f, angle)
            val labelR = s * 0.2f
            drawCircle(label, labelR, c)
            drawCircle(Groove, labelR, c, style = Stroke(3.dp.toPx()))
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(count, style = TextStyle(fontFamily = BungeeFont, fontSize = 22.sp, color = Ink))
            Text(sub.uppercase(), style = TextStyle(fontFamily = MonoFont, fontSize = 9.5.sp, letterSpacing = 0.16.em, color = Ink.copy(alpha = 0.75f)))
        }
    }
}

/** The small spinning disc of "Queueing up": no label, no ring. */
@Composable
fun MiniRecord(size: Dp = 88.dp) {
    val angle = spinAngle(true)
    Canvas(Modifier.size(size)) { disc(center, this.size.minDimension / 2 * 0.95f, angle) }
}
