package com.isstiaung.intros.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.session.MediaController
import android.media.session.PlaybackState
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.isstiaung.intros.Hub
import com.isstiaung.intros.MediaAccess
import com.isstiaung.intros.room.NAME_MAX
import kotlinx.coroutines.delay

private fun granted(context: Context, permission: String) =
    ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

/** The app's name; for one Android won't name, the last part of its package, readably. */
private fun appName(context: Context, pkg: String): String = runCatching {
    val pm = context.packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
}.getOrElse { pkg.substringAfterLast('.').replaceFirstChar { it.uppercase() } }

/**
 * The way in, like the web's front page: the permissions the music needs,
 * then which app to play through. Shown until a music app is picked, and
 * again from Settings, with `onDone` to go back.
 */
@Composable
fun SetupScreen(hub: Hub, onDone: (() -> Unit)? = null) {
    val context = LocalContext.current
    // Bumped whenever the screen comes back, since every grant happens elsewhere.
    var tick by remember { mutableIntStateOf(0) }
    LifecycleResumeEffect(Unit) {
        tick++
        onPauseOrDispose { }
    }
    val media = remember(tick) { MediaAccess.granted(context) }
    var mic by remember(tick) { mutableStateOf(granted(context, Manifest.permission.RECORD_AUDIO)) }
    var notes by remember(tick) {
        mutableStateOf(Build.VERSION.SDK_INT < 33 || granted(context, Manifest.permission.POST_NOTIFICATIONS))
    }
    val askMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { mic = it }
    val askNotes = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { notes = it }
    // After two no's Android stops asking, and Allow did nothing: from then on
    // it opens Intros's own settings page, where the switch is.
    val ask = { permission: String, launcher: androidx.activity.result.ActivityResultLauncher<String> ->
        val asked = context.getSharedPreferences("setup", Context.MODE_PRIVATE)
        val activity = context as? android.app.Activity
        if (asked.getBoolean(permission, false) && activity != null &&
            !androidx.core.app.ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)
        ) {
            context.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", context.packageName, null)),
            )
        } else {
            asked.edit().putBoolean(permission, true).apply()
            launcher.launch(permission)
        }
    }
    val lockScreenClear = remember(tick) { lockScreenMediaHidden(context) == true }

    var players by remember { mutableStateOf(emptyList<MediaController>()) }
    LaunchedEffect(media) {
        while (media) {
            players = MediaAccess.players(context)
            // The app picked last time, running again: carry on with it, no setup
            // needed. Not when the host came here on purpose, from Settings.
            if (onDone == null) {
                players.firstOrNull { it.packageName == hub.conductor.lastPlayer }?.let {
                    hub.conductor.attach(it)
                    return@LaunchedEffect
                }
            }
            delay(1500)
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Eyebrow("Name it before the intro runs out")
        Text("Three seconds of a song. Shout it out. Get it wrong and it costs you.", style = Muted)
    }

    Panel(Modifier.enter()) {
        Eyebrow(if (onDone == null) "Before the first game" else "Settings")
        Step(1, media, "Reach your music app", "Intros plays each clue through the app you already use. Android calls this notification access; Intros reads no notifications.") {
            context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
        Step(2, mic, "Time clues by ear", "Intros listens to your phone's own sound to start each clue on its first note. Nothing is recorded or kept.") {
            ask(Manifest.permission.RECORD_AUDIO, askMic)
        }
        Step(
            3,
            lockScreenClear,
            "Hide the song from your lock screen",
            "Your music app's card on the lock screen names the song that's playing. Turn off “Show media on lock screen” so a glance at the phone doesn't give it away.",
            action = "Open",
        ) { context.startActivity(mediaSettings(context)) }
        if (Build.VERSION.SDK_INT >= 33) {
            Step(4, notes, "Keep going with the screen off", "A game shows a notification while it runs, so your phone can lock without stopping the music.") {
                ask(Manifest.permission.POST_NOTIFICATIONS, askNotes)
            }
        }
    }

    if (media) {
        Panel(Modifier.enter()) {
            Eyebrow("Play through")
            if (players.isEmpty()) {
                Text(
                    "Start a playlist or album in your music app, then come back. Spotify, Amazon Music, YouTube Music, VLC and a browser tab all work.",
                    style = Muted,
                )
            }
            for (player in players) {
                val playing = player.playbackState?.state == PlaybackState.STATE_PLAYING
                val inUse = onDone != null && player.packageName == hub.conductor.lastPlayer
                PlayerRow(appName(context, player.packageName), playlistOf(player), playing, inUse) {
                    hub.conductor.attach(player)
                    onDone?.invoke()
                }
            }
        }
    }
    onDone?.let { Btn("Done", it, Modifier.fillMaxWidth(), kind = Kind.GO, big = true) }
}

/** Whether the lock screen's music card is switched off: true, false, or null if the phone won't say. */
private fun lockScreenMediaHidden(context: Context): Boolean? = runCatching {
    Settings.Secure.getInt(context.contentResolver, "media_controls_lock_screen") == 0
}.getOrNull()

/** The settings screen with the lock-screen media switch, or Sound settings where a phone has no such screen. */
private fun mediaSettings(context: Context): Intent {
    val media = Intent("android.settings.ACTION_MEDIA_CONTROLS_SETTINGS")
    return if (media.resolveActivity(context.packageManager) != null) media else Intent(Settings.ACTION_SOUND_SETTINGS)
}

/** Room for a step's number or tick, so every title starts at the same place. */
private val StepMark = 20.dp
private val StepGap = 10.dp

@Composable
private fun Step(n: Int, done: Boolean, title: String, body: String, action: String = "Allow", onAllow: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(StepGap)) {
                Text(
                    if (done) "✓" else "$n",
                    Modifier.width(StepMark).alignByBaseline(),
                    style = TextStyle(
                        fontFamily = if (done) GroteskFont else BungeeFont,
                        fontWeight = FontWeight.Bold,
                        fontSize = if (done) 16.sp else 14.sp,
                        color = if (done) Volt else Sun,
                        textAlign = TextAlign.Center,
                    ),
                )
                Text(
                    title,
                    Modifier.weight(1f).alignByBaseline(),
                    style = TextStyle(fontFamily = GroteskFont, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = if (done) Volt else Bone),
                )
            }
            if (!done) Text(body, Modifier.padding(start = StepMark + StepGap), style = Tiny)
        }
        if (!done) Btn(action, onAllow, kind = Kind.GO, small = true)
    }
}

/**
 * The playlist's name, when the app shares one; never the song, which would
 * give a clue away before the game starts. Some apps fill this with a label
 * like "Now playing" rather than a name, and Amazon leaves it empty.
 */
private fun playlistOf(player: MediaController): String? =
    player.queueTitle?.toString()?.trim()?.takeIf {
        it.isNotEmpty() && it.lowercase() !in setOf("now playing", "up next", "queue", "playing queue")
    }

@Composable
private fun PlayerRow(app: String, playlist: String?, playing: Boolean, inUse: Boolean, onPick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .hardShadow(4.dp, shape)
            .background(Ink3, shape)
            .border(3.dp, Ink, shape)
            .clickable(onClick = onPick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(app, style = TextStyle(fontFamily = GroteskFont, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Bone))
            Text((if (playing) "Playing" else "Paused") + (playlist?.let { " · $it" } ?: ""), style = Tiny, maxLines = 1)
        }
        Text(if (inUse) "IN USE" else "USE ›", style = TextStyle(fontFamily = BungeeFont, fontSize = 13.sp, color = if (inUse) Sun else Volt))
    }
}
