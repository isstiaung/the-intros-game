package com.isstiaung.intros

import android.content.Context
import android.graphics.Bitmap
import android.util.AtomicFile
import com.isstiaung.intros.room.IdentityMessage
import com.isstiaung.intros.room.Night
import com.isstiaung.intros.room.Peer
import com.isstiaung.intros.room.Room
import com.isstiaung.intros.room.RoomStore
import com.isstiaung.intros.room.RoomView
import com.isstiaung.intros.room.ServerMessage
import com.isstiaung.intros.room.Session
import com.isstiaung.intros.room.StateMessage
import com.isstiaung.intros.room.makeRoomCode
import com.isstiaung.intros.room.wire
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Everything a night of the game needs, for as long as the app is alive: the
 * room, the host's own seat in it, and the conductor that plays the music.
 * One per process; the activity comes and goes around it.
 */
/** Writes the whole file or leaves the old one: AtomicFile syncs before it swaps them. */
internal fun writeAtomically(file: AtomicFile, text: String) {
    val out = file.startWrite()
    try {
        out.write(text.toByteArray())
        file.finishWrite(out)
    } catch (t: Throwable) {
        file.failWrite(out)
        throw t
    }
}

/** A file that wouldn't read, copied aside with the time, for rescuing by hand. */
internal fun keepAside(file: File) {
    runCatching {
        if (file.length() > 0) file.copyTo(File(file.parentFile, "${file.name}.bad-${System.currentTimeMillis()}"), overwrite = true)
    }
}

class Hub(context: Context) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("hub", Context.MODE_PRIVATE)

    /** Every change to the room happens on this one thread, in order, off the main thread. */
    val roomThread = Executors.newSingleThreadExecutor { Thread(it, "room") }

    val room: Room
    val host: HostPeer
    val conductor: Conductor

    /** Cover art for each cued song, by track id, for the host's screen and players' phones. */
    val artwork = ConcurrentHashMap<String, Bitmap>()

    /** Every game played, for the History screen. */
    val history = History(File(app.filesDir, "history.json"))

    init {
        val code = prefs.getString("code", null) ?: makeRoomCode().also { prefs.edit().putString("code", it).apply() }
        room = Room(
            code,
            store = FileStore(File(app.filesDir, "room.json")),
            log = { android.util.Log.i("Room", it) },
            onNight = ::keepNight,
        )
        // A save that won't read (a write cut off by a flat battery) is kept
        // aside rather than overwritten by the fresh room that replaces it.
        if (!room.restore()) keepAside(File(app.filesDir, "room.json"))
        host = HostPeer(this)
        conductor = Conductor(app, this)
        // The host's own screen takes (or takes back) the host's seat. It runs in
        // this process, so it needs no secret to prove itself.
        roomThread.execute {
            room.seatHost(host, hostName)
            // The name they gave, on the board: it also takes over that name if
            // they'd already typed it in, as they did before they were asked.
            if (prefs.contains("hostName")) room.renameHost(hostName)
        }
    }

    /** Showing made-up rooms (debug builds): taps mustn't reach the real room, the music or the prefs. */
    @Volatile var demoing = false

    private val _hostPlays = MutableStateFlow(prefs.getBoolean("hostPlays", true))

    /**
     * Whether the host is playing tonight or running the game. Playing, they're
     * on the board and the answer stays covered behind the hint; as quizmaster
     * they're off the board and see the answer outright, for judging.
     */
    val hostPlays: StateFlow<Boolean> = _hostPlays

    fun setHostPlays(on: Boolean) {
        if (demoing) return
        prefs.edit().putBoolean("hostPlays", on).apply()
        _hostPlays.value = on
    }

    /** What the host asked to be called; they play too, so it's their name on the board. */
    val hostName: String get() = prefs.getString("hostName", null) ?: "Host"

    fun renameHost(name: String) {
        if (demoing) return
        prefs.edit().putString("hostName", name).apply()
        roomThread.execute { room.renameHost(name) }
    }

    /**
     * A game out of the history for good. If it's the one still going, the
     * room lets go of its songs too, so carrying on can't bring it back.
     */
    fun forgetGame(id: String) {
        if (demoing) return
        roomThread.execute {
            history.forget(id)
            room.forgetNight(id)
        }
    }

    /** A game ended: into the history, with a quizmaster off the board, as the finished screen showed it. */
    private fun keepNight(night: Night) {
        history.keep(
            if (hostPlays.value) night
            else night.copy(players = night.players.filter { !it.host }, quizmaster = night.players.find { it.host }?.name),
        )
    }

    internal fun rememberHost(id: String, secret: String) {
        prefs.edit().putString("hostId", id).putString("hostSecret", secret).commit()
    }

    /** The room's save, written whole or not at all, even if the phone dies mid-write. */
    private class FileStore(file: File) : RoomStore {
        private val atomic = AtomicFile(file)
        override fun load(): String? = runCatching { String(atomic.readFully()) }.getOrNull()
        override fun save(json: String) = writeAtomically(atomic, json)
    }

    companion object {
        @Volatile private var instance: Hub? = null
        fun get(context: Context): Hub = instance ?: synchronized(this) { instance ?: Hub(context).also { instance = it } }
    }
}

/**
 * The host's own screen, as one more connection to the room. It speaks the
 * same messages a browser does, so the rules are the room's alone.
 */
class HostPeer(private val hub: Hub) : Peer {
    override var session: Session? = null

    private val _view = MutableStateFlow<RoomView?>(null)
    val view: StateFlow<RoomView?> = _view

    private val _events = MutableSharedFlow<ServerMessage>(extraBufferCapacity = 32)
    /** Everything else the room says: buzzes, errors. */
    val events: SharedFlow<ServerMessage> = _events

    override fun send(text: String) {
        when (val msg = runCatching { wire.decodeFromString(ServerMessage.serializer(), text) }.getOrNull()) {
            is StateMessage -> {
                _view.value = msg.view
                // Straight to the music, on the room's thread: a buzz must stop the
                // clue now, and the screen may be off, so this can't wait for it.
                hub.conductor.onView(msg.view)
            }
            is IdentityMessage -> hub.rememberHost(msg.playerId, msg.secret)
            null -> Unit
            else -> _events.tryEmit(msg)
        }
    }

    override fun close(code: Int, reason: String) = Unit

    fun say(message: JsonObject) {
        if (hub.demoing) return
        hub.roomThread.execute {
            // A fault in one message must not end the party: say so, and carry on.
            runCatching { hub.room.receive(this, message.toString()) }
                .onFailure { android.util.Log.e("Room", "message ${message["t"]} failed", it) }
        }
    }

    fun say(t: String, fields: JsonObjectBuilder.() -> Unit = {}) = say(buildJsonObject {
        put("t", t)
        fields()
    })
}
