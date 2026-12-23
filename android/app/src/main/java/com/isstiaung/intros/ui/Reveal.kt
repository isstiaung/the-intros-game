package com.isstiaung.intros.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.Hub
import com.isstiaung.intros.MusicStatus
import com.isstiaung.intros.room.RoomView
import kotlinx.serialization.json.put

/** The answer, as the web reveals it: the card lands, then on to the next song. */
@Composable
fun RevealScreen(hub: Hub, view: RoomView, music: MusicStatus, hostPlays: Boolean) {
    val round = view.round ?: return
    val track = view.track ?: return
    val winner = view.players.find { it.id == round.winnerId }
    val art = track.artwork?.let { hub.artwork[it] }
    // Long titles step down, as the web's data-length does, so the card never jumps a size.
    // The second tap of a quick pair is ignored: it stopped the song the first had just started.
    val lastTap = remember { longArrayOf(0L) }
    val titleSize = when {
        track.name.length > 60 -> 18.sp
        track.name.length > 32 -> 22.sp
        else -> 28.sp
    }

    key(round.index) {
        Panel(Modifier.slam(round.index)) {
            art?.let {
                val shape = RoundedCornerShape(14.dp)
                Image(
                    it.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop,
                    modifier = Modifier.size(110.dp).hardShadow(6.dp, shape, androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.55f)).clip(shape).border(3.dp, Ink, shape),
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Eyebrow("It was")
                Text(track.name.uppercase(), style = TextStyle(fontFamily = BungeeFont, fontSize = titleSize, lineHeight = titleSize * 1.05f, color = Bone))
                Text(track.artist, style = TextStyle(fontFamily = GroteskFont, fontWeight = FontWeight.Bold, fontSize = 17.sp, color = Sun))
                listOfNotNull(track.album.ifEmpty { null }, track.year).joinToString(" · ").takeIf { it.isNotEmpty() }?.let {
                    Text(it, style = Tiny)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                val shrink = Modifier.weight(1f, fill = false)
                if (winner != null) Pill("${winner.name} takes ${round.awarded ?: 0}", Tone.GO, shrink, maxLines = 3) else Pill("Nobody got it", modifier = shrink)
                if (round.scored.isNotEmpty()) UndoScore(hub, round)
            }
            Btn(if (music.playingWhole) "❚❚ Stop the song" else "▶ Play the song", {
                val t = System.currentTimeMillis()
                if (t - lastTap[0] > 450) {
                    lastTap[0] = t
                    hub.conductor.toggleWhole()
                }
            }, kind = Kind.GO)
        }
    }
    Btn("Next song", { hub.host.say("next") { put("index", round.index) } }, Modifier.fillMaxWidth(), kind = Kind.HOT, big = true)
    Panel {
        Eyebrow("Scores")
        Scoreboard(view.board(hostPlays), view.hostId)
        Latecomer(hub, view, hostPlays)
    }
}
