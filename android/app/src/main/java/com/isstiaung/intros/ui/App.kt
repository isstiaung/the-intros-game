package com.isstiaung.intros.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import kotlinx.coroutines.delay
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.isstiaung.intros.Hub
import com.isstiaung.intros.room.Phase

/** The host's screen, whatever the room is doing: the header, then the phase. */
@Composable
fun IntrosApp(hub: Hub, demoName: String? = null) {
    val liveView by hub.host.view.collectAsState()
    val liveMusic by hub.conductor.status.collectAsState()
    val liveHostPlays by hub.hostPlays.collectAsState()
    // A debug build can show a made-up room instead, to check the screens by eye.
    val demo = demoName?.let { demo(it) }
    val view = demo?.view ?: liveView
    val music = demo?.music ?: liveMusic
    val hostPlays = demo?.hostPlays ?: liveHostPlays
    // Saveable, so turning the phone doesn't close what the host had open.
    var stopOpen by rememberSaveable(demoName) { mutableStateOf(demo?.stopOpen ?: false) }
    var settings by rememberSaveable { mutableStateOf(false) }
    var history by rememberSaveable(demoName) { mutableStateOf(demoName == "history") }
    val scores = remember(demoName) { ScoreMemory() }
    val scroll = rememberScrollState()
    // Just after the screen changes, taps are ignored for a moment: the second
    // tap of a double tap landed on whatever the new screen had put there.
    var settling by remember { mutableStateOf(false) }
    val liveGames by hub.history.games.collectAsState()
    val games = demo?.games ?: liveGames
    IntrosTheme {
        CompositionLocalProvider(LocalScoreMemory provides scores) {
        Box(Modifier.fillMaxSize().backdrop()) {
            val v = view
            if (v == null) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Wordmark(size = 40.sp) }
                return@Box
            }
            // The Stop menu closes by itself whenever the game moves on.
            val phaseKey = "${v.phase}:${v.round?.index}"
            var lastPhase by remember(demoName) { mutableStateOf(phaseKey) }
            if (phaseKey != lastPhase) {
                lastPhase = phaseKey
                stopOpen = false
            }
            BackHandler(enabled = stopOpen) { stopOpen = false }
            // The lobby's board shows no score changes, so it never saw the wipe that led to it.
            LaunchedEffect(v.phase) { if (v.phase == Phase.LOBBY) scores.forget() }
            // Each screen opens at its top: a new round opened at the reveal's scroll, its clock half off.
            LaunchedEffect("$phaseKey:$settings:$history") {
                scroll.scrollTo(0)
                settling = true
                delay(400)
                settling = false
            }
            Column(
                Modifier
                    .fillMaxSize()
                    .safeDrawingPadding()
                    .verticalScroll(scroll)
                    .padding(horizontal = 16.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                // No music app yet: pick one. A game restored after the app was
                // killed carries on from here once it's picked.
                if (demoName == "settings" || music.player == null || settings) {
                    Wordmark(size = 40.sp)
                    val done = if (music.player != null || demoName == "settings") ({ settings = false }) else null
                    // Back from Settings, when there's somewhere to go back to.
                    BackHandler(enabled = done != null) { done?.invoke() }
                    SetupScreen(hub, onDone = done)
                    return@Column
                }
                if (history) {
                    Wordmark(size = 40.sp)
                    HistoryScreen(games, onForget = { hub.forgetGame(it) }, onDone = { history = false })
                    return@Column
                }
                Header(v, music, stopOpen, onStop = { stopOpen = !stopOpen }, onSettings = { settings = true }, onHistory = { history = true })
                if (stopOpen) StopMenu(hub) { stopOpen = false }
                when (v.phase) {
                    Phase.LOBBY -> LobbyScreen(hub, v, hostPlays)
                    Phase.GENRE -> MusicScreen(hub, v, music)
                    Phase.LOADING -> LoadingScreen(v, music)
                    Phase.ROUND -> RoundScreen(hub, v, music, hostPlays)
                    Phase.REVEAL -> RevealScreen(hub, v, music, hostPlays)
                    Phase.FINISHED -> FinishedScreen(hub, v, hostPlays)
                }
            }
            if (v.phase == Phase.FINISHED) Confetti(v.phase)
            if (settling) {
                Box(
                    Modifier.fillMaxSize().pointerInput(Unit) {
                        awaitPointerEventScope {
                            while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
                        }
                    },
                )
            }
        }
        }
    }
}

private val Int.sp get() = androidx.compose.ui.unit.TextUnit(this.toFloat(), androidx.compose.ui.unit.TextUnitType.Sp)
