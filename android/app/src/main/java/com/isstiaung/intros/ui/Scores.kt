package com.isstiaung.intros.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.room.Player
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What a tab can do: score the song, or come off the list (lobby only). */
class TabActions(
    val award: ((Player) -> Unit)? = null,
    val dock: ((Player) -> Unit)? = null,
    val remove: ((Player) -> Unit)? = null,
)

/**
 * Every player's last score seen on a board, and the chips rising off the
 * ones that moved. Kept for the whole app rather than per board: an award
 * goes straight to the reveal, whose board is new, and its "+15" showed
 * nowhere.
 */
class ScoreMemory {
    internal val last = HashMap<String, Int>()
    internal val shown = mutableStateMapOf<String, Chip>()
    internal var seq = 0

    /**
     * The scores were wiped for a new night. Remembered, the last game's rose
     * off the first song as a "−45" when only one or two players had scored.
     */
    fun forget() {
        last.clear()
        shown.clear()
    }
}

val LocalScoreMemory = staticCompositionLocalOf { ScoreMemory() }

/** How long a chip rises for. */
private const val CHIP_MS = 1400L

/**
 * The web's scoreboard: a tab per player, host included and starred. While
 * the host is scoring, tabs stay in the order they were added, so nothing
 * moves under a finger; otherwise they're ranked. The leader's tab is gold.
 * A score that changes sends a "+15" or "−5" rising off it (not in the lobby,
 * where a wiped board isn't a score, nor in History). While scoring, each tab
 * takes the full width, so every Got it and −5 sits in one column, with the
 * buttons under the name where beside it they'd squeeze it to a few letters.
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
    chips: Boolean = actions.remove == null,
) {
    if (players.isEmpty()) {
        Text("Nobody on the board yet.", style = Muted)
        return
    }
    val order = if (ranked) players.sortedByDescending { it.score } else players
    val top = players.maxOf { it.score }
    val rising = if (chips) scoreChips(players) else emptyMap()
    val tab = @Composable { p: Player, modifier: Modifier, stacked: Boolean ->
        Tab(p, isHost = p.id == hostId, lead = top > 0 && p.score == top, misses = misses[p.id] ?: 0, chip = rising[p.id], actions = actions, modifier = modifier, stacked = stacked)
    }
    if (actions.award != null) {
        BoxWithConstraints {
            val stacked = maxWidth < 290.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (p in order) tab(p, Modifier.fillMaxWidth(), stacked)
            }
        }
        return
    }
    FlowRow(
        // Full width, or there is nothing to centre the tabs in: the row was only as wide as they were.
        modifier = if (center) Modifier.fillMaxWidth() else Modifier,
        horizontalArrangement = Arrangement.spacedBy(10.dp, if (center) Alignment.CenterHorizontally else Alignment.Start),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        for (p in order) tab(p, Modifier, false)
    }
}

@Composable
private fun Tab(
    p: Player,
    isHost: Boolean,
    lead: Boolean,
    misses: Int,
    chip: Chip?,
    actions: TabActions,
    modifier: Modifier,
    stacked: Boolean,
) {
    val wide = actions.award != null
    val shape = RoundedCornerShape(12.dp)
    val ink = if (lead) Ink else Bone
    val tab = when {
        lead -> Modifier.hardShadow(4.dp, shape).background(Sun, shape).dashedBorder(3.dp, Ink, 12.dp)
        isHost -> Modifier.hardShadow(4.dp, shape).background(Ink2, shape).border(3.dp, Ink, shape)
        // Names the host typed in sit on the board without a shadow, dashed, as on the web.
        else -> Modifier.background(Ink2, shape).dashedBorder(3.dp, Ink3, 12.dp)
    }
    // The name gives way first, wrapping, so the score and the buttons always show.
    val who = @Composable { m: Modifier ->
        Row(m, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            Box(Modifier.size(8.dp).background(if (lead) Ink else Volt, CircleShape))
            Text(
                p.name + if (isHost) " ★" else "",
                Modifier.weight(1f, fill = false),
                style = TextStyle(fontFamily = GroteskFont, fontWeight = FontWeight.Bold, fontSize = 15.5.sp, color = ink),
            )
            Box(contentAlignment = Alignment.Center) {
                Text("${p.score}".replace('-', '−'), style = TextStyle(fontFamily = BungeeFont, fontSize = 18.sp, color = ink))
                chip?.let { RisingChip(p.id, it) }
            }
            if (misses > 0) {
                Text(if (misses >= 2) "✗$misses" else "✗", style = TextStyle(fontFamily = BungeeFont, fontSize = 13.5.sp, color = if (lead) Ink else Shock))
            }
        }
    }
    val buttons = @Composable {
        actions.award?.let { Btn("Got it", { it(p) }, kind = Kind.GO, small = true) }
        actions.dock?.let { Btn("−5", { it(p) }, kind = if (lead) Kind.OUTLINE else Kind.GHOST, small = true) }
        if (!isHost) actions.remove?.let { remove ->
            Box(
                Modifier
                    .size(36.dp)
                    .border(2.dp, Ink3, CircleShape)
                    .clickable { remove(p) }
                    .clearAndSetSemantics {
                        contentDescription = "Remove ${p.name}"
                        role = Role.Button
                        onClick { remove(p); true }
                    },
                contentAlignment = Alignment.Center,
            ) { Text("×", style = TextStyle(fontFamily = BungeeFont, fontSize = 14.sp, color = Bone)) }
        }
    }
    if (stacked) {
        Column(modifier.then(tab).padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            who(Modifier.fillMaxWidth())
            Row(Modifier.align(Alignment.End), horizontalArrangement = Arrangement.spacedBy(9.dp)) { buttons() }
        }
        return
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
        who(Modifier.weight(1f, fill = wide))
        buttons()
    }
}

/** A change to show on a tab: how much, when, and a fresh key so the same −5 twice plays twice. */
internal class Chip(val delta: Int, val key: Int, val at: Long)

/**
 * The chips to show now. Only when one or two scores moved at once: a reset
 * of the whole board is not a score.
 */
@Composable
private fun scoreChips(players: List<Player>): Map<String, Chip> {
    val memory = LocalScoreMemory.current
    LaunchedEffect(players.map { it.id to it.score }) {
        val changed = players.filter { p -> memory.last[p.id]?.let { it != p.score } == true }
        if (changed.size in 1..2) {
            val now = System.currentTimeMillis()
            for (p in changed) memory.shown[p.id] = Chip(p.score - memory.last.getValue(p.id), ++memory.seq, now)
        }
        for (p in players) memory.last[p.id] = p.score
    }
    return memory.shown
}

/** Rises and fades over its time, picking up where it was on a board that's just appeared; then it's gone. */
@Composable
private fun RisingChip(id: String, chip: Chip) {
    val memory = LocalScoreMemory.current
    val still = reducedMotion()
    val gone = (System.currentTimeMillis() - chip.at).coerceIn(0, CHIP_MS)
    val t = remember(chip.key) { Animatable(gone / CHIP_MS.toFloat()) }
    LaunchedEffect(chip.key) {
        if (!still) launch { t.animateTo(1f, tween((CHIP_MS - gone).toInt(), easing = LinearEasing)) }
        delay(CHIP_MS - gone)
        if (memory.shown[id]?.key == chip.key) memory.shown.remove(id)
    }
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
