package com.isstiaung.intros.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.isstiaung.intros.Hub
import com.isstiaung.intros.room.MAX_PLAYERS
import com.isstiaung.intros.room.NAME_MAX
import com.isstiaung.intros.room.RoomView
import com.isstiaung.intros.room.cleanName
import com.isstiaung.intros.room.sameName
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** Who's playing tonight, then on to the music. */
@Composable
fun LobbyScreen(hub: Hub, view: RoomView, hostPlays: Boolean) {
    var name by remember { mutableStateOf("") }
    val me = view.players.find { it.id == view.hostId }
    var myName by remember(me?.name) { mutableStateOf(me?.name?.takeIf { it != "Host" } ?: "") }
    val full = view.players.size >= MAX_PLAYERS
    val wanted = cleanName(name)
    val twin = view.players.find { wanted.isNotEmpty() && sameName(it.name, wanted) }
    val add = {
        if (wanted.isNotEmpty() && twin == null && !full) {
            hub.host.say("addRoster") { put("name", wanted) }
            name = ""
        }
    }
    val guests = view.players.count { it.id != view.hostId }

    Panel(Modifier.enter()) {
        Eyebrow("Are you playing?")
        TwoWay("I'm playing too", "I'm the quizmaster", rightOn = !hostPlays) { hub.setHostPlays(!it) }
        if (hostPlays) {
            Field(
                value = myName,
                onChange = { myName = it.take(NAME_MAX * 4) },
                placeholder = "Your name",
                modifier = Modifier.fillMaxWidth(),
                onDone = { if (myName.isNotBlank()) hub.renameHost(myName.trim()) },
            )
        }
        Text(
            if (hostPlays) {
                "You're on the board with everyone else. The answer stays hidden until you ask for a hint. You picked the music, so play it straight."
            } else {
                "You run the game and see each answer as it plays. You're not on the board."
            },
            style = Muted,
        )
    }

    Panel(Modifier.enter()) {
        Eyebrow("Who’s playing?")
        // Add stands as tall as the field beside it.
        Row(Modifier.height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Field(
                value = name,
                onChange = { name = it.take(NAME_MAX * 4) },
                placeholder = if (full) "That’s the lot — 12 is the limit" else "Add a name",
                modifier = Modifier.weight(1f),
                onDone = add,
                enabled = !full,
            )
            Btn("Add", add, Modifier.fillMaxHeight(), kind = Kind.GO, enabled = !full && wanted.isNotEmpty() && twin == null)
        }
        twin?.let { Text("${it.name} is already on the list.", style = Tiny) }
        Scoreboard(view.board(hostPlays), view.hostId, actions = TabActions(remove = { p -> hub.host.say("removePlayer") { put("playerId", p.id) } }))
        if (guests == 0) {
            Text(
                "Nobody added yet. Add names before you start; there’s no adding them mid-game.",
                style = Tiny,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
    Btn("Pick the music", { hub.host.say("nominateGenres") { putJsonArray("options") {} } }, Modifier.fillMaxWidth(), kind = Kind.HOT, big = true)
}
