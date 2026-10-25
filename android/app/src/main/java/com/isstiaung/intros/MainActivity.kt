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
import kotlinx.coroutines.launch
import com.isstiaung.intros.ui.IntrosApp

class MainActivity : ComponentActivity() {
    /** A made-up room to show instead of the real one: debug builds only, for checking the screens. */
    private val demoName = androidx.compose.runtime.mutableStateOf<String?>(null)

    private fun readDemo(intent: Intent?) {
        val debuggable = applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0
        demoName.value = if (debuggable) intent?.getStringExtra("demo") else null
        Hub.get(this).demoing = demoName.value != null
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
        // screen: the lock screen's music card names the song playing.
        lifecycleScope.launch {
            hub.host.view.collect { view ->
                val inGame = view?.phase in setOf(Phase.LOADING, Phase.ROUND, Phase.REVEAL)
                if (android.os.Build.VERSION.SDK_INT >= 27) {
                    setShowWhenLocked(inGame)
                } else {
                    @Suppress("DEPRECATION")
                    if (inGame) window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
                    else window.clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
                }
                if (inGame) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }
}
