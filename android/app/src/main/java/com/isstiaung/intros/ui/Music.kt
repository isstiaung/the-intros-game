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
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.Hub
import com.isstiaung.intros.MusicStatus
import com.isstiaung.intros.room.ROUND_COUNTS
import com.isstiaung.intros.room.RoomView
import kotlinx.coroutines.delay
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** Hands the room the host's music, and starts the game. */
fun startGame(hub: Hub, music: MusicStatus) {
    val app = music.player ?: "your music app"
    hub.host.say("chooseGenre") {
        putJsonObject("option") {
            put("id", "device:$app")
            put("label", app)
            put("emoji", "🎵")
        }
    }
    hub.host.say("start")
}

/**
 * Picking the music. The web browsed Spotify here; on the phone the music is
 * whatever the host has queued in their own app, so this is how many songs,
 * which app, and go.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MusicScreen(hub: Hub, view: RoomView, music: MusicStatus) {
    val app = music.player ?: "your music app"
    Panel(Modifier.enter()) {
        Eyebrow("How many songs")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (n in ROUND_COUNTS) {
                val on = n == view.roundCount
                Box(
                    Modifier
                        .then(if (on) Modifier.pop(view.roundCount) else Modifier)
                        .defaultMinSize(minWidth = 44.dp, minHeight = 44.dp)
                        .background(if (on) Sun else Ink3, RoundedCornerShape(10.dp))
                        .border(2.dp, if (on) Ink else Ink3, RoundedCornerShape(10.dp))
                        .selectable(selected = on, role = Role.RadioButton) { hub.host.say("setRoundCount") { put("count", n) } }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    contentAlignment = Alignment.Center,
                ) { Text("$n", style = TextStyle(fontFamily = BungeeFont, fontSize = 15.sp, color = if (on) Ink else Bone)) }
            }
        }
    }
    Panel(Modifier.enter()) {
        Eyebrow("The music")
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Playing through $app", style = Body, modifier = Modifier.weight(1f))
            Btn("Change", { hub.conductor.detach() }, kind = Kind.GHOST, small = true)
        }
        Text("Start the playlist or album you want in $app. Whatever's queued in it is the game's playlist.", style = Muted)
        Tip("Turn on shuffle in $app, or start a radio or a mix, so nobody knows what's coming next. You included.")
        Tip("Download it first if the Wi-Fi might be patchy: no stalls, no waiting.")
    }
    view.error?.let { Notice { Text(it, style = Body) } }
    Btn("Play 🎵 $app", { startGame(hub, music) }, Modifier.fillMaxWidth(), kind = Kind.GO, big = true)
}

@Composable
private fun Tip(text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("★", style = Tiny.copy(color = Sun))
        Text(text, style = Tiny)
    }
}

/** "Queueing up": the phone is cueing a song. */
@Composable
fun LoadingScreen(view: RoomView, music: MusicStatus) {
    Panel(Modifier.enter()) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Spacer(Modifier.height(6.dp))
            MiniRecord()
            Eyebrow("Queueing up")
            Text("🎵 ${music.player ?: view.chosenGenre?.label ?: ""}", style = DisplayText, textAlign = TextAlign.Center)
            Text("${view.roundCount} songs, up to thirty seconds each.", style = Tiny, textAlign = TextAlign.Center)
        }
        if (music.adBreak != null) AdBreak(music.adEndsAt, "The next song follows it.")
        music.problem?.let { Notice { Text(it, style = Body) } }
    }
}

/**
 * An ad playing out loud, as on the radio, with how long it has left when
 * the music app says. Each ad in a break counts down on its own.
 */
@Composable
fun AdBreak(endsAt: Long?, then: String) {
    Notice {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Ad break", style = Body.copy(fontWeight = FontWeight.Bold), modifier = Modifier.weight(1f))
            endsAt?.let { AdLeft(it) }
        }
        Text("$then Ads play out loud, as on the radio.", style = Tiny)
    }
}

/** "0:23", ticking down; gone at nothing, while the next ad in the break, if any, says its length. */
@Composable
private fun AdLeft(endsAt: Long) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(endsAt) {
        while (true) {
            now = System.currentTimeMillis()
            delay(250)
        }
    }
    val left = ((endsAt - now + 999) / 1000).coerceAtLeast(0)
    if (left <= 0) return
    Text(
        "%d:%02d".format(left / 60, left % 60),
        style = TextStyle(fontFamily = BungeeFont, fontSize = 22.sp, color = Sun, fontFeatureSettings = "tnum"),
    )
}
