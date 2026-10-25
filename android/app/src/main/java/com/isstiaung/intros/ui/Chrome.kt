package com.isstiaung.intros.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.Hub
import com.isstiaung.intros.MusicStatus
import com.isstiaung.intros.room.Phase
import com.isstiaung.intros.room.RoomView

/**
 * The web's titlecard: the name in Bungee, with a pink and a teal copy
 * knocked out of register behind it, like a worn VHS sleeve.
 */
@Composable
fun Wordmark(text: String = "Intros", size: TextUnit = 30.sp) {
    val style = TextStyle(fontFamily = BungeeFont, fontSize = size, letterSpacing = 0.06.em)
    Box {
        Text(text.uppercase(), Modifier.offset((-3).dp, 2.dp), style = style.copy(color = Shock.copy(alpha = 0.85f)))
        Text(text.uppercase(), Modifier.offset(3.dp, (-2).dp), style = style.copy(color = Volt.copy(alpha = 0.85f)))
        Text(text.uppercase(), style = style.copy(color = Sun))
    }
}

/**
 * Along the top: the game's name, the music, which song this is, and Stop.
 * Stop reads Close while its menu is open, and isn't offered in the lobby
 * or once the game is over.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Header(view: RoomView, music: MusicStatus, stopOpen: Boolean, onStop: () -> Unit, onSettings: () -> Unit, onHistory: () -> Unit) {
    val inGame = view.phase == Phase.ROUND || view.phase == Phase.REVEAL
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Column(Modifier.weight(1f)) {
                Eyebrow("The Intros Game")
                Wordmark()
            }
        }
        // Pills are shorter than buttons, so the row lines them up on their middles.
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            if (inGame || view.phase == Phase.LOADING || view.phase == Phase.GENRE) {
                music.player?.let { Pill("🎵 $it") }
            }
            if (inGame) view.round?.let { Pill("Round ${it.index + 1}/${view.totalRounds}", Tone.GOLD) }
            if (view.phase != Phase.LOBBY && view.phase != Phase.FINISHED) {
                Btn(if (stopOpen) "Close" else "Stop", onStop, kind = Kind.GHOST, small = true)
            }
            // Back to permissions and the music app, or the games so far, but not
            // mid-round, where a stray tap would cost a clue.
            if (view.phase == Phase.LOBBY || view.phase == Phase.GENRE || view.phase == Phase.FINISHED) {
                Btn("Settings", onSettings, kind = Kind.GHOST, small = true)
                Btn("History", onHistory, kind = Kind.GHOST, small = true)
            }
        }
    }
}

/** The web's mode switch: two choices in a pill, the chosen one pink. */
@Composable
fun TwoWay(left: String, right: String, rightOn: Boolean, onChoose: (Boolean) -> Unit) {
    val shape = androidx.compose.foundation.shape.RoundedCornerShape(50)
    Row(
        Modifier
            .fillMaxWidth()
            .background(Ink, shape)
            .border(3.dp, Ink3, shape)
            .padding(5.dp),
    ) {
        for ((i, label) in listOf(left, right).withIndex()) {
            val on = (i == 1) == rightOn
            Box(
                Modifier
                    .weight(1f)
                    .then(if (on) Modifier.background(Shock, shape) else Modifier)
                    // Read out as a choice of two, with which is on, not just by colour.
                    .selectable(selected = on, role = Role.RadioButton) { onChoose(i == 1) }
                    .padding(vertical = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(label.uppercase(), style = TextStyle(fontFamily = BungeeFont, fontSize = 13.sp, color = if (on) Ink else Dim, textAlign = androidx.compose.ui.text.style.TextAlign.Center))
            }
        }
    }
}

/** Who's on the board: everyone, or everyone but a host who's running the game. */
fun RoomView.board(hostPlays: Boolean) = if (hostPlays) players else players.filter { it.id != hostId }

/**
 * Three ways out of a game in progress, away from the game's own buttons and
 * asked first, since ending a party game by mis-tap would be miserable.
 */
@Composable
fun StopMenu(hub: Hub, onClose: () -> Unit) {
    Panel(Modifier.enter()) {
        Eyebrow("Stop the game")
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Different music", { hub.host.say("backToGenre"); onClose() }, Modifier.fillMaxWidth(), kind = Kind.GO)
            Btn("Finish and show scores", { hub.host.say("endGame"); onClose() }, Modifier.fillMaxWidth(), kind = Kind.GOLD)
            Btn("Back to the lobby", { hub.host.say("restart"); onClose() }, Modifier.fillMaxWidth(), kind = Kind.HOT)
            Btn("Keep playing", onClose, Modifier.fillMaxWidth(), kind = Kind.GHOST)
        }
        Text(
            "Different music keeps everyone’s scores and sends you back to pick the music. Back to the lobby wipes the scores and starts the night over.",
            style = Tiny,
        )
    }
}
