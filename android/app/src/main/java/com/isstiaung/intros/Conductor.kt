package com.isstiaung.intros

import android.content.Context
import android.content.Intent
import android.media.session.MediaController
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.isstiaung.intros.engine.ClipEngine
import com.isstiaung.intros.engine.Meter
import com.isstiaung.intros.engine.MuteGuard
import com.isstiaung.intros.room.ClipStatus
import com.isstiaung.intros.room.Phase
import com.isstiaung.intros.room.RoomView
import com.isstiaung.intros.room.Track
import com.isstiaung.intros.room.cleanTitle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.put
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** What the music is doing, for the host's screen. */
data class MusicStatus(
    /** The app the game plays through: "Spotify", "Amazon Music". */
    val player: String? = null,
    val cueing: Boolean = false,
    /** An ad is playing out before the next song: its title. */
    val adBreak: String? = null,
    /** When the ad on now ends, by the wall clock, if the music app says how long it is. */
    val adEndsAt: Long? = null,
    /** The whole song is playing for the room at the reveal. */
    val playingWhole: Boolean = false,
    /** The player takes a seek; without one, Skip intro can't start a clue later. */
    val canSeek: Boolean = true,
    /** Something went wrong that the host should know about, in words. */
    val problem: String? = null,
    /** Nobody has touched the game for a long while: the phone may sleep until they do. */
    val letGo: Boolean = false,
)

/**
 * Plays the room's music. Watches the room as the host sees it and turns it
 * into the clip engine's moves: cue a song when the room is waiting for one,
 * play (or carry on) when the clock starts, stop when the host pauses or
 * scores, and report back the first note and the end.
 *
 * The engine blocks while a clue plays, so it lives on a thread of its own.
 * Every change of what the room wants playing gets a new number; a clue asks
 * as it goes whether its number is still the one wanted, so a Pause, a Carry
 * on or a score can never be lost or arrive for the wrong clue.
 */
class Conductor(private val context: Context, private val hub: Hub) {
    private val engineThread = Executors.newSingleThreadScheduledExecutor { Thread(it, "engine") }
    private val main = Handler(Looper.getMainLooper())

    @Volatile private var engine: ClipEngine? = null
    private var meter: Meter? = null

    private val _status = MutableStateFlow(MusicStatus())
    val status: StateFlow<MusicStatus> = _status

    /** What the room wants playing ("index:stage:take"), or null for silence. */
    private var lastWant: String? = null
    /** Bumped whenever that changes; a clue plays only while its number is current. */
    @Volatile private var wantedGen = 0L
    /** The number of the clue the engine is in, or -1. */
    @Volatile private var playingGen = -1L
    @Volatile private var cueing = false
    @Volatile private var routeLatencyMs = 0L
    /** Whether the engine holds the player for a game; set on the engine thread. */
    private var armed = false
    /** The host asked for the whole song; set at once, so a quick Next still stops it. */
    @Volatile private var wholeWanted = false
    /** Songs cued this game, for their ids. */
    private var cued = 0
    /**
     * Bumped whenever the game is left (lobby, music step, finish). A cue
     * started before then reports nothing: its song or its failure belongs to
     * a game that's over. On the room's thread.
     */
    @Volatile private var gameEpoch = 0
    /** The song playing whole at the reveal, to notice when the player moves past it. */
    @Volatile private var wholeTitle: String? = null
    /** An ad came up behind that song. It plays out; the song after it mustn't. */
    @Volatile private var adAfterWhole = false
    /** Whether a meter has been tried since the microphone was allowed. On the engine thread. */
    private var meterTried = false
    /** Whether the service that keeps a game going with the screen off has started. On the engine thread. */
    private var serviceUp = false
    /** When the host last did anything in the game. */
    @Volatile private var lastTouchAt = SystemClock.elapsedRealtime()
    /**
     * A game nobody has touched for this long is let go of: the party ended
     * mid-song and the phone went into a pocket. Held on, it kept the phone
     * awake all night, and paused the host's music the next time they played
     * some. Any tap in the game takes hold again. A test shortens it.
     */
    @Volatile var letGoAfterMs = LET_GO_AFTER_MS

    init {
        // A game that died holding the phone's mute gives the sound back, once
        // per launch: the player is paused, then the phone unmuted. Run on every
        // screen it unmuted a browser game mid-way whenever the phone turned.
        engineThread.execute { MuteGuard(context).recover() }
        engineThread.scheduleWithFixedDelay({ tend() }, 10, 10, TimeUnit.SECONDS)
        engineThread.scheduleWithFixedDelay({ watchWhole() }, 1, 1, TimeUnit.SECONDS)
    }

    private val prefs = context.getSharedPreferences("conductor", Context.MODE_PRIVATE)

    /** The music app last played through, to pick back up after a restart. */
    val lastPlayer: String? get() = prefs.getString("player", null)

    /** Plays the game through this player from now on. */
    fun attach(player: MediaController) {
        if (hub.demoing) return
        prefs.edit().putString("player", player.packageName).apply()
        engineThread.execute {
            engine?.release()
            meter?.stop()
            armed = false
            adAfterWhole = false
            lastTouchAt = SystemClock.elapsedRealtime()
            meterTried = micAllowed()
            val m = Meter().takeIf { it.start() }
            meter = m
            val e = ClipEngine(context, player, { pkg -> MediaAccess.players(context).firstOrNull { it.packageName == pkg } }, m, null) { event, detail ->
                onEngineEvent(event, detail)
            }
            engine = e
            routeLatencyMs = ClipEngine.routeLatencyMs().coerceAtLeast(0)
            _status.value = MusicStatus(player = e.appName(), canSeek = e.canSeek())
            // Pick the game up wherever the room is: a restored one may be waiting for a song.
            hub.roomThread.execute {
                lastWant = null
                hub.host.view.value?.let { onView(it) }
            }
        }
    }

    val attached: Boolean get() = engine != null

    /** Lets go of the player and gives the phone its sound back. */
    fun detach(forget: Boolean = true) {
        if (hub.demoing) return
        // "Change" means pick another app; letting go for other reasons keeps it.
        if (forget) prefs.edit().remove("player").apply()
        // A clue cut off here must stop the room's clock too, or it runs out unheard.
        if (hub.host.view.value?.round?.clip?.status == ClipStatus.PLAYING) hub.host.say("pause")
        wantedGen++
        engine?.stop()
        engineThread.execute {
            engine?.release()
            engine = null
            armed = false
            serviceUp = false
            adAfterWhole = false
            meter?.stop()
            meter = null
            _status.value = MusicStatus()
        }
        context.stopService(Intent(context, GameService::class.java))
    }

    private fun micAllowed() =
        context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED

    /**
     * Starts the meter once the microphone is allowed. A host who picked their
     * music app first and allowed the microphone afterwards played the whole
     * night on rough timing, since the meter was only ever started with the
     * app. Once per grant: a phone that won't meter isn't asked every clue.
     * On the engine thread, between clues.
     */
    private fun ensureMeter() {
        val e = engine ?: return
        if (meter != null || meterTried || !micAllowed()) return
        meterTried = true
        val m = Meter().takeIf { it.start() } ?: return
        meter = m
        e.setMeter(m)
        android.util.Log.i("Engine", "meter-started after the music app was picked")
    }

    /* ------------------------------------------------------------------ */

    /** The room changed. Called on the room's thread with the host's view, for every change. */
    fun onView(view: RoomView) {
        lastTouchAt = SystemClock.elapsedRealtime()
        if (_status.value.letGo) _status.value = _status.value.copy(letGo = false)
        follow(view)
    }

    /** Brings the music into line with the room. On the room's thread. */
    private fun follow(view: RoomView) {
        val inGame = view.phase == Phase.LOADING || view.phase == Phase.ROUND || view.phase == Phase.REVEAL
        if (!inGame) gameEpoch++
        // The whole song ends before the engine lets go of the player: let go
        // first, and a browser's mute was put back after it, with nothing left
        // to lift it.
        if (view.phase != Phase.REVEAL && (wholeWanted || _status.value.playingWhole)) {
            wholeWanted = false
            engineThread.execute { stopWholeNow() }
        }
        engineThread.execute { setArmed(inGame) }

        val round = view.round
        val playing = round != null && round.clip.status == ClipStatus.PLAYING && view.phase == Phase.ROUND
        val want = round?.takeIf { playing }?.let { "${it.index}:${it.stage}:${it.take}" }
        if (want != lastWant) {
            lastWant = want
            val gen = ++wantedGen
            // Whatever was playing stops at once: a pause, a score, the reveal, a new take.
            engine?.stop()
            if (want != null) engineThread.execute { playClip(gen) }
        }

        if (view.phase == Phase.LOADING && !cueing) {
            cueing = true
            val epoch = gameEpoch
            engineThread.execute { cue(epoch) }
        }
        if (view.phase == Phase.LOBBY || view.phase == Phase.GENRE) {
            cued = 0
            hub.artwork.clear()
        }
        // Scores wiped, a new night: the last one's songs may come round again.
        if (view.phase == Phase.LOBBY) engineThread.execute { engine?.forgetPlayed() }
    }

    /** Takes hold of the player for a game, or lets go of it after one. On the engine thread. */
    private fun setArmed(on: Boolean) {
        if (armed == on) return
        val e = engine ?: return
        armed = on
        runCatching { e.setArmed(on) }
        if (on) {
            startService()
        } else {
            context.stopService(Intent(context, GameService::class.java))
            serviceUp = false
        }
    }

    /**
     * Android refuses this when Intros isn't on screen. Thrown from here, it
     * left the game stuck on "getting the next song" until the app was
     * restarted; now tend() asks again until it's taken.
     */
    private fun startService() {
        serviceUp = runCatching {
            androidx.core.content.ContextCompat.startForegroundService(context, Intent(context, GameService::class.java))
        }.onFailure { android.util.Log.w("Conductor", "game service not started: $it") }.isSuccess
    }

    private fun playClip(gen: Long) {
        val e = engine ?: return
        if (gen != wantedGen) return
        // Read the room now, not when this was queued: a Carry on queued behind
        // a stop must pick up from where that stop left the clock.
        val view = hub.host.view.value ?: return
        val round = view.round ?: return
        val clip = round.clip
        if (clip.status != ClipStatus.PLAYING) return
        if (!MediaAccess.granted(context)) {
            if (gen == wantedGen) hub.host.say("pause")
            lostAccess()
            return
        }
        // The player must still be on this round's song, or the reveal would name the wrong one.
        // Carrying on too: after the app came back, the player may have moved on.
        val track = view.track
        if (track != null && cleanTitle(e.currentTitle()) != track.name) {
            if (gen == wantedGen) hub.host.say("pause")
            _status.value = _status.value.copy(problem = clipProblem("cue-lost"))
            return
        }

        val index = round.index
        val stage = round.stage
        val take = round.take
        adAfterWhole = false
        ensureMeter()
        playingGen = gen
        _status.value = _status.value.copy(problem = null)
        try {
            val result = e.play(clip.limitMs, clip.elapsedMs, round.skipMs, object : ClipEngine.ClipListener {
                override fun onFirstNote(c: ClipEngine.Clip) {
                    // The room's countdown starts when the room can hear the music,
                    // which is this far behind the phone's own output.
                    main.postDelayed({
                        if (gen == wantedGen) hub.host.say("clipStarted") { put("index", index); put("stage", stage); put("take", take) }
                    }, routeLatencyMs)
                }

                override fun onClueEnd(c: ClipEngine.Clip) {
                    hub.host.say("clipEnded") { put("index", index); put("stage", stage); put("take", take) }
                }
            }) { gen == wantedGen }
            when {
                result.ok || result.problem == "stopped" -> Unit
                else -> {
                    // The clue didn't make it: hold the room's clock where it is and say why.
                    if (gen == wantedGen) hub.host.say("pause")
                    _status.value = _status.value.copy(problem = clipProblem(result.problem))
                }
            }
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        } finally {
            if (playingGen == gen) playingGen = -1
        }
    }

    /**
     * Tells the room the outcome of a cue, and only then lets another cue
     * start. Both happen on the room's thread, in order, so a "waiting for a
     * song" update can't slip in between and cue a second song.
     */
    private fun cue(epoch: Int) {
        fun settle(outcome: () -> Unit) {
            hub.roomThread.execute {
                val current = epoch == gameEpoch
                if (current) runCatching(outcome).onFailure { android.util.Log.e("Conductor", "settling a cue failed", it) }
                cueing = false
                // A cue for a game since left says nothing. If the next game is
                // already waiting for its first song, cue that now.
                if (!current) hub.host.view.value?.let { onView(it) }
            }
        }
        val e = engine
        if (e == null) {
            // No music app yet: a game restored after the app was killed waits
            // here, and picking the app carries it on.
            settle { }
            return
        }
        if (!MediaAccess.granted(context)) {
            // Waits here; tend() tries again once access is back.
            lostAccess()
            settle { }
            return
        }
        setArmed(true)
        adAfterWhole = false
        ensureMeter()
        _status.value = _status.value.copy(cueing = true, problem = null)
        try {
            val cue = e.cueNext()
            if (cue.ok) {
                val song = e.song()
                val id = "song-${cued++}"
                if (song.artwork != null) hub.artwork[id] = song.artwork else hub.artwork.remove(id)
                val track = Track(
                    id = id,
                    uri = "device:${e.appName()}",
                    name = cleanTitle(cue.title.ifEmpty { song.title }),
                    artist = cue.artist.ifEmpty { song.artist },
                    album = song.album,
                    artwork = if (song.artwork != null) id else null,
                    year = song.year.ifEmpty { null },
                )
                // Read again with each song: an ad, say, offers no seek while it plays.
                _status.value = _status.value.copy(canSeek = e.canSeek())
                settle { hub.room.queueTrack(track) }
            } else {
                val words = cueProblem(cue.problem)
                when (cue.problem) {
                    // The playlist is done: the game ends after the songs already played.
                    "playlist-ended", "all-played" -> settle { hub.room.endQueue() }
                    else -> settle { hub.room.cueFailed(words) }
                }
                if (epoch == gameEpoch) _status.value = _status.value.copy(problem = words)
            }
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            settle { }
        } catch (t: RuntimeException) {
            android.util.Log.e("Conductor", "cue failed", t)
            settle { hub.room.cueFailed("Couldn't get the next song ready. Try again.") }
        } finally {
            _status.value = _status.value.copy(cueing = false)
        }
    }

    /** The whole song for the room at the reveal, or stop it. */
    fun toggleWhole() {
        if (hub.demoing) return
        lastTouchAt = SystemClock.elapsedRealtime()
        wholeWanted = !(wholeWanted || _status.value.playingWhole)
        val start = wholeWanted
        engineThread.execute {
            val e = engine
            if (!start) {
                stopWholeNow()
            } else if (e != null && wholeWanted && hub.host.view.value?.phase == Phase.REVEAL) {
                e.playWhole()
                wholeTitle = e.title()
                _status.value = _status.value.copy(playingWhole = true)
            } else {
                // Nothing to play it on, or the reveal's gone: the next tap is a Play again, not a Stop.
                wholeWanted = false
            }
        }
    }

    private fun stopWholeNow() {
        if (!_status.value.playingWhole) return
        engine?.stopWhole()
        wholeTitle = null
        _status.value = _status.value.copy(playingWhole = false)
    }

    /**
     * The whole song at the reveal ran out. The next song mustn't play on out
     * loud; an ad after it plays out, as ever, and is heard to its end before
     * the next song is cued.
     */
    private fun watchWhole() {
        val e = engine ?: return
        if (adAfterWhole) {
            // The ad is over. Left alone, the song behind it played to the room
            // until the host tapped Next, with nothing on screen to stop it.
            if (runCatching { e.isAd() }.getOrDefault(true)) return
            adAfterWhole = false
            runCatching { e.stopWhole() }
            return
        }
        val title = wholeTitle ?: return
        if (!_status.value.playingWhole || runCatching { e.title() }.getOrDefault(title) == title) return
        if (runCatching { e.isAd() }.getOrDefault(false)) {
            wholeTitle = null
            wholeWanted = false
            adAfterWhole = true
            _status.value = _status.value.copy(playingWhole = false)
        } else {
            wholeWanted = false
            runCatching { stopWholeNow() }
        }
    }

    /** Between clues: keeps a paused player's session alive and the cued song at its start. */
    private fun tend() {
        val e = engine ?: return
        ensureMeter()
        if (armed && !serviceUp) startService()
        // A game left waiting for a song while access was gone: try again once it's back.
        if (!cueing && hub.host.view.value?.phase == Phase.LOADING && MediaAccess.granted(context)) {
            hub.roomThread.execute { hub.host.view.value?.let { follow(it) } }
            return
        }
        if (!armed || playingGen >= 0 || cueing || _status.value.playingWhole || adAfterWhole) return
        if (SystemClock.elapsedRealtime() - lastTouchAt > letGoAfterMs) {
            // The game stays as it is; the next tap in it takes hold again.
            android.util.Log.i("Engine", "let-go nothing touched for ${letGoAfterMs / 60_000} min")
            setArmed(false)
            _status.value = _status.value.copy(letGo = true)
            return
        }
        if (!MediaAccess.granted(context)) {
            lostAccess()
            return
        }
        runCatching { e.tend() }.getOrNull()?.let { problem ->
            _status.value = _status.value.copy(problem = clipProblem(problem))
        }
    }

    private fun lostAccess() {
        _status.value = _status.value.copy(
            problem = "Intros can't reach your music app any more. Allow notification access for Intros again in Settings.",
        )
    }

    private fun onEngineEvent(event: String, detail: String) {
        when (event) {
            "ad-break" -> _status.value = _status.value.copy(adBreak = detail, adEndsAt = null)
            "ad-left" -> {
                val left = detail.toLongOrNull() ?: -1
                _status.value = _status.value.copy(adEndsAt = if (left >= 0) System.currentTimeMillis() + left else null)
            }
            "ad-break-over" -> _status.value = _status.value.copy(adBreak = null, adEndsAt = null)
            "speaker-changed" -> Regex("routeLatencyMs=(\\d+)").find(detail)?.groupValues?.get(1)?.toLongOrNull()?.let { routeLatencyMs = it }
        }
        android.util.Log.i("Engine", "$event $detail")
    }

    private fun clipProblem(problem: String): String = when {
        problem == "no-sound" -> "The music app says it's playing, but nothing came out. Skip this song?"
        problem == "cue-lost" -> "Something moved the music app off this song. Skip it to carry on."
        problem == "player-gone" -> "The music app closed. Open it, press play, then come back."
        problem == "interrupted:call" -> "A call came in. Play the clue again when you're ready."
        problem == "interrupted:speaker-changed" -> "The speaker changed. Play the clue again."
        problem == "interrupted:player-gone" -> "The music app closed. Open it, press play, then come back."
        problem.startsWith("interrupted") -> "Something else took the sound. Play the clue again."
        else -> "The clue didn't play properly. Try it again."
    }

    private companion object {
        const val LET_GO_AFTER_MS = 60 * 60_000L
    }

    private fun cueProblem(problem: String): String = when (problem) {
        "playlist-ended" -> "That's the end of the playlist."
        "all-played" -> "Every song in this playlist has had its turn."
        "no-skips-left" -> "The music app won't skip any more. A free plan's skip limit, most likely."
        "player-gone" -> "The music app closed. Open it, press play, then come back."
        else -> "Couldn't get the next song ready. Check the music app is playing a playlist."
    }
}
