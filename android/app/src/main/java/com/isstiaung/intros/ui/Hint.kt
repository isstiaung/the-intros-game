package com.isstiaung.intros.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.room.Track
import com.isstiaung.intros.room.graphemes
import com.isstiaung.intros.room.hintTitle
import com.isstiaung.intros.room.isHideable
import com.isstiaung.intros.room.revealOrder

/**
 * The host can play too (src/components/AnswerHint.tsx): the answer stays
 * covered, and each tap gives away only as much as asked for. A letter at a
 * time, word starts first, then the artist, or everything at once. Covered
 * again for every new song: the caller keys it on the round.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AnswerHint(track: Track) {
    var open by remember { mutableStateOf(false) }
    var shown by remember { mutableIntStateOf(0) }
    var artist by remember { mutableStateOf(false) }
    val chars = remember(track.name) { graphemes(hintTitle(track.name)) }
    val order = remember(chars) { revealOrder(chars) }
    val letters = order.size

    if (!open) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            // Hint keeps to the right edge, in line with the buttons above it.
            Text("Answer hidden so you can play too.", style = Tiny, modifier = Modifier.weight(1f))
            Btn("Hint", { open = true }, kind = Kind.GHOST, small = true)
        }
        return
    }

    val visible = remember(shown, order) { order.take(shown).toSet() }
    Column(
        Modifier.fillMaxWidth().dashedBorder(2.dp, Ink3, 12.dp).padding(horizontal = 16.dp, vertical = 13.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            buildAnnotatedString {
                chars.forEachIndexed { i, c ->
                    when {
                        c.isBlank() -> append(" ")
                        !isHideable(c) -> withStyle(SpanStyle(color = Bone)) { append(c) }
                        i in visible -> withStyle(SpanStyle(color = Sun)) { append(c) }
                        else -> withStyle(SpanStyle(color = Dim)) { append("_") }
                    }
                }
            },
            style = TextStyle(fontFamily = MonoFont, fontSize = 19.sp, letterSpacing = 0.2.em, lineHeight = 26.sp),
        )
        Text(
            if (artist) {
                buildAnnotatedString {
                    append("by ")
                    withStyle(SpanStyle(color = Bone, fontWeight = FontWeight.Bold)) { append(track.artist) }
                }
            } else {
                buildAnnotatedString { append("$letters letters · $shown shown") }
            },
            style = Tiny,
        )
        // The buttons stay where they are, dimmed once used up: one that vanished
        // slid the next under a finger, and a double tap on Artist gave away everything.
        val lastTap = remember { longArrayOf(0L) }
        val once = { action: () -> Unit ->
            val t = System.currentTimeMillis()
            if (t - lastTap[0] > 450) {
                lastTap[0] = t
                action()
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val moreLetters = shown < letters
            val all = !moreLetters && artist
            Rung("+ Letter", done = !moreLetters, dashed = moreLetters, onClick = if (moreLetters) ({ once { shown++ } }) else null)
            Rung("Artist", done = artist, dashed = !artist, onClick = if (!artist) ({ once { artist = true } }) else null)
            Rung("Everything", done = all, dashed = !all, onClick = if (!all) ({
                once {
                    shown = letters
                    artist = true
                }
            }) else null)
        }
    }
}
