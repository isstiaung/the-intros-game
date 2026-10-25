package com.isstiaung.intros.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.Hub
import com.isstiaung.intros.MusicStatus
import com.isstiaung.intros.room.ClipStatus
import com.isstiaung.intros.room.LADDER
import com.isstiaung.intros.room.RoomView
import com.isstiaung.intros.room.isLastRung
import com.isstiaung.intros.room.pointsAtStage
import kotlinx.serialization.json.put

/**
 * One rung of the web's ladder, or one of the hint's buttons: Space Mono in
 * a small rounded box. The label shrinks a little rather than wrap, so the
 * whole ladder fits on one line.
 */
@Composable
fun Rung(
    text: String,
    modifier: Modifier = Modifier,
    current: Boolean = false,
    done: Boolean = false,
    dashed: Boolean = false,
    pad: Dp = 11.dp,
    onClick: (() -> Unit)? = null,
) {
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier
            .then(if (current) Modifier.pop(text) else Modifier)
            .alpha(if (done) 0.4f else 1f)
            .defaultMinSize(minHeight = 36.dp)
            .then(
                when {
                    current -> Modifier.background(Sun, shape).border(2.dp, Sun, shape)
                    dashed -> Modifier.dashedBorder(2.dp, Ink3, 8.dp)
                    else -> Modifier.border(2.dp, Ink3, shape)
                },
            )
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = pad, vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(
            text,
            style = TextStyle(fontFamily = MonoFont, fontSize = 12.sp, color = if (current) Ink else Dim, textAlign = TextAlign.Center),
            maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 12.sp, stepSize = 0.5.sp),
        )
    }
}

/**
 * A round, as the web host page has it: the record clock, what a right
 * answer is worth now, the ladder, the controls, and the scores to tap.
 */
@Composable
fun RoundScreen(hub: Hub, view: RoomView, music: MusicStatus, hostPlays: Boolean) {
    val round = view.round ?: return
    val clip = round.clip
    val now = frameClock()
    val playing = clip.status == ClipStatus.PLAYING
    val ended = clip.status == ClipStatus.ENDED
    // A double tap on Play must not play and pause: the second tap of a quick pair is ignored.
    val lastTap = remember { longArrayOf(0L) }

    key(round.index) {
        Panel(Modifier.enter(round.index)) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                RecordClock(clip, now, Modifier.fillMaxWidth(0.66f))
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Eyebrow("Worth right now")
                Text(
                    "${pointsAtStage(round.stage)}",
                    modifier = Modifier.pop(round.stage),
                    style = TextStyle(fontFamily = BungeeFont, fontSize = 38.sp, color = Sun),
                )
            }
            // Every rung the same width, all on one line, so the next one's always where the eye expects.
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LADDER.forEachIndexed { i, r ->
                    val label = "${r.ms / 1000}s · ${r.points}"
                    val cell = Modifier.weight(1f)
                    when {
                        i == round.stage -> Rung(label, cell, current = true, pad = 3.dp)
                        i < round.stage -> Rung(label, cell, done = true, pad = 3.dp)
                        // Jump straight to a longer clue. Forward only: dropping back
                        // would raise the prize after the room had heard more.
                        else -> Rung(label, cell, dashed = true, pad = 3.dp) {
                            if (i == round.stage + 1) hub.host.say("extend") { put("from", round.stage) }
                            else hub.host.say("setStage") { put("stage", i) }
                        }
                    }
                }
            }

            // Two by two, in columns: no button moves when Play turns to Pause.
            val tap = {
                val t = System.currentTimeMillis()
                if (t - lastTap[0] > 350) {
                    lastTap[0] = t
                    if (playing) hub.host.say("pause") else hub.host.say("play") { put("awaitSound", true) }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Halves {
                    Btn(
                        when {
                            ended -> "Time’s up"
                            playing -> "❚❚ Pause"
                            else -> "▶ Play"
                        },
                        tap,
                        it,
                        kind = Kind.GO,
                        enabled = !ended,
                        tight = true,
                    )
                    Btn("↻ Again", { hub.host.say("replay") }, it, tight = true)
                }
                Halves {
                    if (isLastRung(round.stage)) {
                        Btn("No more clue", {}, it, kind = Kind.GOLD, enabled = false, tight = true)
                    } else {
                        val next = LADDER[round.stage + 1]
                        Btn("Give them ${next.ms / 1000}s", { hub.host.say("extend") { put("from", round.stage) } }, it, kind = Kind.GOLD, tight = true)
                    }
                    Btn("Nobody got it", { hub.host.say("reveal") }, it, kind = Kind.GHOST, tight = true)
                }
            }

            SkipIntro(hub, round.skipMs)

            music.adBreak?.let {
                Notice {
                    Text("Ad break. The clue follows it.", style = Body.copy(fontWeight = FontWeight.Bold))
                    Text("Ads play out loud, as on the radio.", style = Tiny)
                }
            }
            music.problem?.let { problem ->
                Notice {
                    Text(problem, style = Body.copy(fontWeight = FontWeight.Bold))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Btn("Try again", {
                            hub.host.say("replay")
                            hub.host.say("play") { put("awaitSound", true) }
                        }, kind = Kind.GO, small = true)
                        Btn("Skip this song", { hub.host.say("next") { put("index", round.index) } }, kind = Kind.GHOST, small = true)
                    }
                }
            }

            view.track?.let { track ->
                if (hostPlays) AnswerHint(track) else Answer(track)
            }
        }
    }

    Panel {
        Eyebrow("Scores")
        Scoreboard(
            view.board(hostPlays), view.hostId, round.misses,
            TabActions(
                award = { p -> hub.host.say("award") { put("playerId", p.id) } },
                dock = { p -> hub.host.say("dock") { put("playerId", p.id) } },
            ),
        )
    }
}

/** A quizmaster isn't playing, so the answer's in plain sight, for judging. */
@Composable
private fun Answer(track: com.isstiaung.intros.room.Track) {
    Column(
        Modifier.fillMaxWidth().dashedBorder(2.dp, Ink3, 12.dp).padding(horizontal = 16.dp, vertical = 13.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Eyebrow("The answer")
        Text(track.name.uppercase(), style = TextStyle(fontFamily = BungeeFont, fontSize = 19.sp, color = Bone))
        Text(track.artist, style = TextStyle(fontFamily = GroteskFont, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = Sun))
    }
}

/** Two buttons side by side, each half the row, as tall as the taller one. */
@Composable
private fun Halves(content: @Composable (Modifier) -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        content(Modifier.weight(1f).fillMaxHeight())
    }
}

/**
 * Past an intro that's talking or noise: each tap starts the clue five
 * seconds further into the song and plays it again from there, at the same
 * length and for the same points. A silent intro needs nothing: the clue
 * already counts from the first note. Under the controls, in the same two
 * columns; From the top waits, dimmed, until there's something to undo.
 */
@Composable
private fun SkipIntro(hub: Hub, skipMs: Long) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Halves {
            Btn("Skip intro +5s", { hub.host.say("skipIntro") }, it, kind = Kind.GHOST, small = true, tight = true)
            Btn(
                "From the top",
                { hub.host.say("skipIntro") { put("reset", true) } },
                it,
                kind = Kind.GHOST,
                small = true,
                tight = true,
                enabled = skipMs > 0,
            )
        }
        if (skipMs > 0) Text("Each clue starts ${skipMs / 1000}s into the song.", style = Tiny)
    }
}
