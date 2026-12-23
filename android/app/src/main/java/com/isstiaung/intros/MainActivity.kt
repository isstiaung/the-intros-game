package com.isstiaung.intros

import android.content.Intent
import android.media.AudioManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import android.view.WindowManager
import androidx.lifecycle.lifecycleScope
import com.isstiaung.intros.room.Phase
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import com.isstiaung.intros.ui.IntrosApp

class MainActivity : ComponentActivity() {
    /** A made-up room to show instead of the real one: debug builds only, for checking the screens. */
    private val demoName = androidx.compose.runtime.mutableStateOf<String?>(null)

    private fun readDemo(intent: Intent?) {
        val debuggable = applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0
        demoName.value = if (debuggable) intent?.getStringExtra("demo") else null
        Hub.get(this).demoing = demoName.value != null
        // Debug builds only: `--ei letGoSeconds 30` shortens the hour a game sits untouched before it's let go.
        if (debuggable) intent?.getIntExtra("letGoSeconds", 0)?.takeIf { it > 0 }?.let { Hub.get(this).conductor.letGoAfterMs = it * 1000L }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Kept as the activity's own, so turning the phone doesn't bring back an older one.
        setIntent(intent)
        readDemo(intent)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        readDemo(intent)
        // Between clues nothing is playing, so Android would send the volume
        // buttons to the ringer. In the game they mean the music.
        volumeControlStream = AudioManager.STREAM_MUSIC
        enableEdgeToEdge()
        val hub = Hub.get(this)
        setContent { IntrosApp(hub, demoName.value) }
        // During a game the screen stays on, and Intros shows over the lock
        // screen: the lock screen's music card names the song playing. A game
        // left untouched for an hour lets the screen go off again; left on a
        // table, it had stayed lit all night.
        lifecycleScope.launch {
            hub.host.view.combine(hub.conductor.status) { view, music ->
                (view?.phase in setOf(Phase.LOADING, Phase.ROUND, Phase.REVEAL)) to music.letGo
            }.distinctUntilChanged().collect { (inGame, letGo) ->
                if (android.os.Build.VERSION.SDK_INT >= 27) {
                    setShowWhenLocked(inGame)
                } else {
                    @Suppress("DEPRECATION")
                    if (inGame) window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
                    else window.clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
                }
                if (inGame && !letGo) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }
}
