package com.isstiaung.intros.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.room.Player
import kotlinx.coroutines.delay

/** What a tab can do: score the song, or come off the list (lobby only). */
class TabActions(
    val award: ((Player) -> Unit)? = null,
    val dock: ((Player) -> Unit)? = null,
    val remove: ((Player) -> Unit)? = null,
)

/**
 * The web's scoreboard: a tab per player, host included and starred. While
 * the host is scoring, tabs stay in the order they were added, so nothing
 * moves under a finger; otherwise they're ranked. The leader's tab is gold.
 * A score that changes sends a "+15" or "−5" rising off it. While scoring,
 * each tab takes the full width, so every Got it and −5 sits in one column.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Scoreboard(
    players: List<Player>,
    hostId: String,
    misses: Map<String, Int> = emptyMap(),
    actions: TabActions = TabActions(),
    ranked: Boolean = actions.award == null && actions.remove == null,
    center: Boolean = false,
) {
    if (players.isEmpty()) {
        Text("Nobody on the board yet.", style = Muted)
        return
    }
    val order = if (ranked) players.sortedByDescending { it.score } else players
    val top = players.maxOf { it.score }
    val chips = scoreChips(players)
    val tab = @Composable { p: Player, modifier: Modifier ->
        Tab(p, isHost = p.id == hostId, lead = top > 0 && p.score == top, misses = misses[p.id] ?: 0, chip = chips[p.id], actions = actions, modifier = modifier)
    }
    if (actions.award != null) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (p in order) tab(p, Modifier.fillMaxWidth())
        }
        return
    }
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(10.dp, if (center) Alignment.CenterHorizontally else Alignment.Start),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        for (p in order) tab(p, Modifier)
    }
}

@Composable
private fun Tab(p: Player, isHost: Boolean, lead: Boolean, misses: Int, chip: Chip?, actions: TabActions, modifier: Modifier) {
    val wide = actions.award != null
    val shape = RoundedCornerShape(12.dp)
    val ink = if (lead) Ink else Bone
    val tab = when {
        lead -> Modifier.hardShadow(4.dp, shape).background(Sun, shape).dashedBorder(3.dp, Ink, 12.dp)
        isHost -> Modifier.hardShadow(4.dp, shape).background(Ink2, shape).border(3.dp, Ink, shape)
        // Names the host typed in sit on the board without a shadow, dashed, as on the web.
        else -> Modifier.background(Ink2, shape).dashedBorder(3.dp, Ink3, 12.dp)
    }
    Row(
        modifier
            // In the lobby the host's tab has no ×, and stands as tall as the rest anyway.
            .defaultMinSize(minHeight = if (actions.remove != null) 52.dp else 0.dp)
            .then(tab)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Row(
            if (wide) Modifier.weight(1f) else Modifier,
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            Box(Modifier.size(8.dp).background(if (lead) Ink else Volt, CircleShape))
            Text(
                p.name + if (isHost) " ★" else "",
                if (wide) Modifier.weight(1f, fill = false) else Modifier,
                style = TextStyle(fontFamily = GroteskFont, fontWeight = FontWeight.Bold, fontSize = 15.5.sp, color = ink),
            )
            Box(contentAlignment = Alignment.Center) {
                Text("${p.score}".replace('-', '−'), style = TextStyle(fontFamily = BungeeFont, fontSize = 18.sp, color = ink))
                chip?.let { RisingChip(it) }
            }
            if (misses > 0) {
                Text(if (misses >= 2) "✗$misses" else "✗", style = TextStyle(fontFamily = BungeeFont, fontSize = 13.5.sp, color = if (lead) Ink else Shock))
            }
        }
        actions.award?.let { Btn("Got it", { it(p) }, kind = Kind.GO, small = true) }
        actions.dock?.let { Btn("−5", { it(p) }, kind = if (lead) Kind.OUTLINE else Kind.GHOST, small = true) }
        if (!isHost) actions.remove?.let {
            Box(
                Modifier.size(36.dp).border(2.dp, Ink3, CircleShape).clickable { it(p) },
                contentAlignment = Alignment.Center,
            ) { Text("×", style = TextStyle(fontFamily = BungeeFont, fontSize = 14.sp, color = Bone)) }
        }
    }
}

/** A change to show on a tab: how much, and a fresh key so the same −5 twice plays twice. */
private data class Chip(val delta: Int, val key: Int)

/**
 * The chips to show now. Only when one or two scores moved at once: a reset
 * of the whole board is not a score.
 */
@Composable
private fun scoreChips(players: List<Player>): Map<String, Chip> {
    val last = remember { mutableStateMapOf<String, Int>() }
    val shown = remember { mutableStateMapOf<String, Chip>() }
    var seq by remember { mutableIntStateOf(0) }
    val changed = players.filter { p -> last[p.id]?.let { it != p.score } == true }
    LaunchedEffect(players.map { it.id to it.score }) {
        if (changed.size in 1..2) {
            for (p in changed) shown[p.id] = Chip(p.score - (last[p.id] ?: p.score), ++seq)
        }
        for (p in players) last[p.id] = p.score
        val keys = changed.map { it.id }
        delay(1400)
        for (id in keys) shown.remove(id)
    }
    return shown
}

@Composable
private fun RisingChip(chip: Chip) {
    val still = reducedMotion()
    val t = remember(chip.key) { Animatable(0f) }
    LaunchedEffect(chip.key) { if (!still) t.animateTo(1f, tween(1300)) }
    val gain = chip.delta > 0
    Text(
        (if (gain) "+" else "−") + kotlin.math.abs(chip.delta),
        modifier = Modifier
            .graphicsLayer {
                translationY = if (still) -10.dp.toPx() else (-12f - 26f * t.value) * density
                alpha = if (still) 1f else (1f - (t.value - 0.6f).coerceAtLeast(0f) / 0.4f)
            }
            .background(if (gain) Volt else Shock, RoundedCornerShape(50))
            .border(2.dp, Ink, RoundedCornerShape(50))
            .padding(horizontal = 7.dp, vertical = 1.dp),
        style = TextStyle(fontFamily = BungeeFont, fontSize = 13.5.sp, color = Ink),
    )
}
