package com.isstiaung.intros.room

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RoomTest {
    private var now = 1_000_000L
    private var ids = 0
    private val saved = arrayOfNulls<String>(1)
    private val store = object : RoomStore {
        override fun load() = saved[0]
        override fun save(json: String) { saved[0] = json }
    }
    private val nights = mutableListOf<Night>()
    private val room = Room("ABCD", clock = { now }, store = store, newId = { "p${++ids}" }, onNight = { nights += it })

    /** A connection that keeps everything it's sent. */
    private inner class FakePeer : Peer {
        val received = mutableListOf<JsonObject>()
        var closedWith: Int? = null
        override var session: Session? = null
        override fun send(text: String) { received += wire.parseToJsonElement(text).jsonObject }
        override fun close(code: Int, reason: String) { closedWith = code }
        fun say(json: String) = room.receive(this, json)
        fun last(t: String) = received.last { it["t"]!!.jsonPrimitive.content == t }
        fun view(): RoomView = wire.decodeFromJsonElement(RoomView.serializer(), last("state")["view"]!!)
        val id get() = session!!.playerId
    }

    private fun join(name: String, asHost: Boolean = false, id: String? = null, secret: String? = null): FakePeer {
        val peer = FakePeer()
        room.connect(peer)
        val idPart = if (id == null) "null" else "\"$id\""
        val secretPart = if (secret == null) "null" else "\"$secret\""
        peer.say("""{"t":"hello","playerId":$idPart,"secret":$secretPart,"name":"$name","asHost":$asHost}""")
        return peer
    }

    private fun song(n: Int) = Track("t$n", "device:$n", "Song $n", "Artist $n", "Album", null, null)

    /** A host, in a round of the first song, with `mode` set. */
    private fun inRound(mode: String = "buzzers"): FakePeer {
        val host = join("Host", asHost = true)
        host.say("""{"t":"setMode","mode":"$mode"}""")
        host.say("""{"t":"chooseGenre","option":{"id":"device","label":"My playlist","emoji":"🎵"}}""")
        host.say("""{"t":"start"}""")
        room.queueTrack(song(0))
        return host
    }

    @Test fun `the first to say hello as host gets the room`() {
        val host = join("Host", asHost = true)
        val identity = host.last("identity")
        assertTrue(identity["isHost"]!!.jsonPrimitive.content.toBoolean())
        assertEquals(host.id, host.view().hostId)
        val guest = join("Dave", asHost = true)
        assertFalse(guest.last("identity")["isHost"]!!.jsonPrimitive.content.toBoolean())
    }

    @Test fun `a seat is resumed by its secret, never by its id alone`() {
        val host = join("Host", asHost = true)
        val secret = host.last("identity")["secret"]!!.jsonPrimitive.content
        room.disconnect(host)
        val impostor = join("Mallory", id = host.id, secret = "guess")
        assertNotEquals(host.id, impostor.id)
        val back = join("Host", id = host.id, secret = secret)
        assertEquals(host.id, back.id)
        assertTrue(back.view().you.isHost)
    }

    @Test fun `a second Dave is turned away to pick another name`() {
        join("Host", asHost = true)
        join("Dave")
        val twin = join("dave")
        assertEquals(RoomClose.NAME_TAKEN, twin.closedWith)
        assertEquals("name-taken", twin.last("error")["code"]!!.jsonPrimitive.content)
    }

    @Test fun `a phone joining as a roster name sits straight down in it`() {
        val host = join("Host", asHost = true)
        host.say("""{"t":"addRoster","name":"Priya"}""")
        val priyaSeat = room.state.players.single { it.name == "Priya" }.id
        val phone = join("priya")
        assertEquals(priyaSeat, phone.id)
        assertTrue(room.state.players.single { it.id == priyaSeat }.claimed)
    }

    @Test fun `nameless joiners are numbered`() {
        join("Host", asHost = true)
        join("")
        join("")
        assertEquals(listOf("Host", "Player", "Player 2"), room.state.players.map { it.name })
    }

    @Test fun `guests can't send the host's messages`() {
        val host = inRound()
        val guest = join("Dave")
        guest.say("""{"t":"reveal"}""")
        guest.say("""{"t":"award","playerId":"${guest.id}"}""")
        assertEquals(Phase.ROUND, room.state.phase)
        assertEquals(0, room.state.players.single { it.id == guest.id }.score)
        assertNotNull(host)
    }

    @Test fun `the round starts when the phone cues its song`() {
        val host = join("Host", asHost = true)
        host.say("""{"t":"chooseGenre","option":{"id":"device","label":"My playlist","emoji":"🎵"}}""")
        host.say("""{"t":"start"}""")
        assertEquals(Phase.LOADING, host.view().phase)
        room.queueTrack(song(0))
        val view = host.view()
        assertEquals(Phase.ROUND, view.phase)
        assertEquals("Song 0", view.track?.name)
    }

    @Test fun `players see the song only at the reveal`() {
        val host = inRound()
        val guest = join("Dave")
        assertNull(guest.view().track)
        host.say("""{"t":"reveal"}""")
        assertEquals("Song 0", guest.view().revealed?.name)
        assertEquals("Song 0", guest.view().track?.name)
    }

    @Test fun `the clock and the buzzers wait for the first note`() {
        val host = inRound()
        val guest = join("Dave")
        host.say("""{"t":"play","awaitSound":true}""")
        assertEquals(true, room.state.round!!.clip.starting)
        now += 2_000
        guest.say("""{"t":"buzz"}""")
        assertTrue(room.state.round!!.buzzes.isEmpty())
        assertEquals(0L, room.elapsedNow(room.state.round!!.clip))

        host.say("""{"t":"clipStarted","index":0,"stage":0,"take":0}""")
        assertNull(room.state.round!!.clip.starting)
        now += 1_200
        guest.say("""{"t":"buzz"}""")
        val buzz = room.state.round!!.buzzes.single()
        assertEquals(1_200L, buzz.atMs)
        assertEquals(ClipStatus.PAUSED, room.state.round!!.clip.status)
        assertEquals("Dave", guest.last("buzz")["name"]!!.jsonPrimitive.content)
    }

    @Test fun `a right answer scores the rung and reveals, once`() {
        val host = inRound()
        val guest = join("Dave")
        host.say("""{"t":"play"}""")
        guest.say("""{"t":"buzz"}""")
        host.say("""{"t":"judge","playerId":"${guest.id}","correct":true}""")
        host.say("""{"t":"award","playerId":"${guest.id}"}""")
        assertEquals(15, room.state.players.single { it.id == guest.id }.score)
        assertEquals(Phase.REVEAL, room.state.phase)
    }

    @Test fun `a wrong guess costs five each time, and a double-tap only once`() {
        val host = inRound("one-phone")
        host.say("""{"t":"addRoster","name":"Dave"}""")
        val dave = room.state.players.single { it.name == "Dave" }.id
        host.say("""{"t":"dock","playerId":"$dave"}""")
        now += 500
        host.say("""{"t":"dock","playerId":"$dave"}""")
        assertEquals(-5, room.state.players.single { it.id == dave }.score)
        now += 1_300
        host.say("""{"t":"dock","playerId":"$dave"}""")
        assertEquals(-10, room.state.players.single { it.id == dave }.score)
        assertEquals(2, room.state.round!!.misses[dave])
        // And still free to take the song.
        host.say("""{"t":"award","playerId":"$dave"}""")
        assertEquals(5, room.state.players.single { it.id == dave }.score)
    }

    @Test fun `a report about an older take is ignored`() {
        val host = inRound()
        host.say("""{"t":"play","awaitSound":true}""")
        host.say("""{"t":"replay"}""")
        host.say("""{"t":"play","awaitSound":true}""")
        host.say("""{"t":"clipEnded","index":0,"stage":0,"take":0}""")
        assertEquals(ClipStatus.PLAYING, room.state.round!!.clip.status)
        host.say("""{"t":"clipEnded","index":0,"stage":0,"take":1}""")
        assertEquals(ClipStatus.ENDED, room.state.round!!.clip.status)
    }

    @Test fun `the ladder only climbs, one rung per tap`() {
        val host = inRound()
        host.say("""{"t":"extend","from":0}""")
        host.say("""{"t":"extend","from":0}""")
        assertEquals(1, room.state.round!!.stage)
        host.say("""{"t":"setStage","stage":0}""")
        assertEquals(1, room.state.round!!.stage)
        host.say("""{"t":"setStage","stage":3}""")
        assertEquals(3, room.state.round!!.stage)
        assertEquals(15_000L, room.state.round!!.clip.limitMs)
    }

    @Test fun `a buzz after the clue ran out ends it instead`() {
        val host = inRound()
        val guest = join("Dave")
        host.say("""{"t":"play"}""")
        now += 3_100
        guest.say("""{"t":"buzz"}""")
        assertTrue(room.state.round!!.buzzes.isEmpty())
        assertEquals(ClipStatus.ENDED, room.state.round!!.clip.status)
    }

    @Test fun `next waits for a song the phone hasn't cued yet, and stops when the playlist runs out`() {
        val host = inRound()
        host.say("""{"t":"next","index":0}""")
        assertEquals(Phase.LOADING, room.state.phase)
        host.say("""{"t":"next","index":0}""")
        assertEquals(1, room.state.pendingIndex)
        room.queueTrack(song(1))
        assertEquals(1, room.state.round!!.index)
        assertEquals(Phase.ROUND, room.state.phase)

        room.endQueue()
        assertEquals(2, host.view().totalRounds)
        host.say("""{"t":"next","index":1}""")
        assertEquals(Phase.FINISHED, room.state.phase)
    }

    @Test fun `a song cued during the reveal is ready for next`() {
        val host = inRound()
        host.say("""{"t":"reveal"}""")
        room.queueTrack(song(1))
        host.say("""{"t":"next","index":0}""")
        assertEquals(Phase.ROUND, room.state.phase)
        assertEquals("Song 1", host.view().track?.name)
    }

    @Test fun `a removed player is told and shut out`() {
        val host = join("Host", asHost = true)
        val guest = join("Dave")
        host.say("""{"t":"removePlayer","playerId":"${guest.id}"}""")
        assertEquals(RoomClose.REMOVED, guest.closedWith)
        assertTrue(room.state.players.none { it.name == "Dave" })
    }

    @Test fun `a flood is heard for sixty messages, then dropped`() {
        val host = join("Host", asHost = true)
        repeat(100) { host.say("""{"t":"ping","sent":$it}""") }
        assertEquals(59, host.received.count { it["t"]!!.jsonPrimitive.content == "pong" })
        now += 1_000
        host.say("""{"t":"ping","sent":1}""")
        assertEquals(60, host.received.count { it["t"]!!.jsonPrimitive.content == "pong" })
    }

    @Test fun `views carry nulls the page tests for, and leave out what's optional`() {
        val host = join("Host", asHost = true)
        val view = host.last("state")["view"]!!.jsonObject
        assertTrue(view.containsKey("track") && view["track"] is kotlinx.serialization.json.JsonNull)
        assertTrue(view.containsKey("round") && view["round"] is kotlinx.serialization.json.JsonNull)
        assertEquals(JsonPrimitive("one-phone"), view["mode"])
        assertEquals(JsonPrimitive("lobby"), view["phase"])
        val player = (view["players"] as kotlinx.serialization.json.JsonArray)[0].jsonObject
        assertFalse(player.containsKey("roster"))

        host.say("""{"t":"chooseGenre","option":{"id":"device","label":"My playlist","emoji":"🎵"}}""")
        host.say("""{"t":"start"}""")
        room.queueTrack(song(0))
        val clip = host.last("state")["view"]!!.jsonObject["round"]!!.jsonObject["clip"]!!.jsonObject
        assertFalse(clip.containsKey("starting"))
        assertEquals(JsonPrimitive("cued"), clip["status"])
    }

    @Test fun `a room comes back as it was saved`() {
        val host = inRound()
        host.say("""{"t":"play"}""")
        val again = Room("ABCD", clock = { now }, store = store)
        again.restore()
        assertEquals(Phase.ROUND, again.state.phase)
        assertEquals("Song 0", again.state.queue.single().name)
        assertTrue(again.state.players.none { it.connected })
    }

    @Test fun `the host's own screen takes back its seat without the secret`() {
        val host = join("Host", asHost = true)
        val hostId = host.id
        room.disconnect(host)
        val screen = FakePeer()
        room.seatHost(screen)
        assertEquals(hostId, screen.id)
        assertTrue(screen.view().you.isHost)
    }

    @Test fun `the host's own name, already on the list, becomes the host's seat`() {
        val screen = FakePeer()
        room.seatHost(screen)
        screen.say("""{"t":"addRoster","name":"Tarun"}""")
        screen.say("""{"t":"addRoster","name":"Meera"}""")
        room.renameHost("tarun")
        assertEquals(listOf("tarun", "Meera"), room.state.players.map { it.name })
        assertEquals(room.state.hostId, room.state.players[0].id)
    }

    @Test fun `a fresh room seats the host's screen as host`() {
        val screen = FakePeer()
        room.seatHost(screen)
        assertTrue(screen.view().you.isHost)
        assertEquals(1, room.state.players.size)
    }

    @Test fun `a cue failing mid-game ends it with the scores, not back at the start`() {
        val host = inRound("one-phone")
        host.say("""{"t":"next","index":0}""")
        room.cueFailed("No skips left.")
        assertEquals(Phase.FINISHED, room.state.phase)
        assertEquals("No skips left.", room.state.error)
        assertEquals(1, room.state.queue.size)
    }

    @Test fun `the song count is fixed once a game has songs`() {
        val host = inRound("one-phone")
        host.say("""{"t":"next","index":0}""")
        host.say("""{"t":"setRoundCount","count":5}""")
        assertEquals(ROUNDS_PER_GAME, room.state.roundCount)
    }

    @Test fun `skip intro moves the clue on, same rung and prize, misses kept`() {
        val host = inRound("one-phone")
        host.say("""{"t":"addRoster","name":"Dave"}""")
        val dave = room.state.players.single { it.name == "Dave" }.id
        host.say("""{"t":"dock","playerId":"$dave"}""")
        host.say("""{"t":"play","awaitSound":true}""")
        host.say("""{"t":"skipIntro"}""")
        var round = room.state.round!!
        assertEquals(5_000L, round.skipMs)
        assertEquals(1, round.take)
        assertEquals(0, round.stage)
        assertEquals(ClipStatus.CUED, round.clip.status)
        assertEquals(1, round.misses[dave])
        host.say("""{"t":"skipIntro"}""")
        host.say("""{"t":"extend","from":0}""")
        round = room.state.round!!
        assertEquals(10_000L, round.skipMs)
        assertEquals(1, round.stage)
        host.say("""{"t":"skipIntro","reset":true}""")
        assertEquals(0L, room.state.round!!.skipMs)
    }

    @Test fun `carrying on waits for the music too`() {
        val host = inRound()
        host.say("""{"t":"play","awaitSound":true}""")
        host.say("""{"t":"clipStarted","index":0,"stage":0,"take":0}""")
        now += 1_000
        host.say("""{"t":"pause"}""")
        host.say("""{"t":"play","awaitSound":true}""")
        assertEquals(true, room.state.round!!.clip.starting)
        now += 500
        assertEquals(1_000L, room.elapsedNow(room.state.round!!.clip))
    }

    @Test fun `judge takes correct as JavaScript would`() {
        val host = inRound()
        val guest = join("Dave")
        host.say("""{"t":"play"}""")
        guest.say("""{"t":"buzz"}""")
        host.say("""{"t":"judge","playerId":"${guest.id}","correct":1}""")
        assertEquals(15, room.state.players.single { it.id == guest.id }.score)
    }

    @Test fun `names keep whole emoji and stop at sixteen characters`() {
        assertEquals("🎸🎸🎸", cleanName("  🎸🎸🎸  "))
        assertEquals(16, cleanName("abcdefghijklmnopqrstuvwxyz").length)
        assertEquals("Dave Smith", cleanName("Dave \t  Smith"))
        assertEquals("Dave Smith", cleanName("\u00a0Dave\u3000Smith\u202f"))
        assertTrue(sameName("Zoë", "ZOË"))
    }

    @Test fun `scores crown the top, or nobody`() {
        val a = Player("a", "Dave", 10, true, true)
        val b = Player("b", "Priya", 10, true, true)
        assertEquals("Dave and Priya tie", winnerHeadline(listOf(a, b)))
        assertEquals("Nobody wins", winnerHeadline(listOf(a.copy(score = 0))))
    }

    /** A One Phone game with these names on the board, in a round of the first song. */
    private fun oneGame(vararg names: String): FakePeer {
        val host = join("Host", asHost = true)
        host.say("""{"t":"setMode","mode":"one-phone"}""")
        for (n in names) host.say("""{"t":"addRoster","name":"$n"}""")
        playOn(host)
        return host
    }

    /** Picks the music and starts, as the music step does. */
    private fun playOn(host: FakePeer, first: Int = 0) {
        host.say("""{"t":"chooseGenre","option":{"id":"device:Spotify","label":"Spotify","emoji":"🎵"}}""")
        host.say("""{"t":"start"}""")
        room.queueTrack(song(first))
    }

    private fun idOf(name: String) = room.state.players.single { it.name == name }.id

    @Test fun `a finished game is kept, song by song`() {
        val host = oneGame("Dave", "Priya")
        host.say("""{"t":"dock","playerId":"${idOf("Priya")}"}""")
        host.say("""{"t":"extend","from":0}""")
        host.say("""{"t":"award","playerId":"${idOf("Dave")}"}""")
        host.say("""{"t":"next","index":0}""")
        room.queueTrack(song(1))
        host.say("""{"t":"reveal"}""")
        // A second Nobody got it is the same reveal, not another song.
        host.say("""{"t":"reveal"}""")
        assertTrue(nights.isEmpty())
        host.say("""{"t":"endGame"}""")

        val night = nights.single()
        assertEquals(2, night.songs.size)
        val first = night.songs[0]
        assertEquals("Song 0", first.name)
        assertEquals("Dave", first.winner)
        assertEquals(10, first.points)
        assertEquals(5_000L, first.clueMs)
        assertEquals(mapOf("Priya" to 1), first.misses)
        assertEquals("Spotify", first.music)
        assertNull(night.songs[1].winner)
        assertEquals(3_000L, night.songs[1].clueMs)
        assertEquals(listOf("Dave" to 10, "Host" to 0, "Priya" to -5), night.players.map { it.name to it.score })
        assertTrue(night.players.single { it.name == "Host" }.host)
        assertEquals("Dave wins", night.headline())
    }

    @Test fun `another round with the same scores is the same game`() {
        val host = oneGame("Dave")
        host.say("""{"t":"award","playerId":"${idOf("Dave")}"}""")
        host.say("""{"t":"endGame"}""")
        host.say("""{"t":"backToGenre"}""")
        playOn(host, first = 1)
        host.say("""{"t":"award","playerId":"${idOf("Host")}"}""")
        host.say("""{"t":"endGame"}""")

        assertEquals(2, nights.size)
        assertEquals(nights[0].id, nights[1].id)
        assertEquals(listOf("Song 0", "Song 1"), nights[1].songs.map { it.name })
        assertEquals("Host and Dave tie", nights[1].headline())
        // Starting over afterwards keeps nothing new: that game was kept when it finished.
        host.say("""{"t":"restart"}""")
        assertEquals(2, nights.size)
    }

    @Test fun `a game left for the lobby is kept, and the next is a new one`() {
        val host = oneGame("Dave")
        host.say("""{"t":"award","playerId":"${idOf("Dave")}"}""")
        host.say("""{"t":"restart"}""")
        assertEquals(1, nights.size)
        assertEquals(15, nights[0].players.first().score)
        assertTrue(room.state.played.isEmpty())

        host.say("""{"t":"nominateGenres","options":[]}""")
        playOn(host, first = 5)
        host.say("""{"t":"reveal"}""")
        host.say("""{"t":"endGame"}""")
        assertEquals(2, nights.size)
        assertNotEquals(nights[0].id, nights[1].id)
        assertEquals(listOf("Song 5"), nights[1].songs.map { it.name })
        assertEquals("Nobody wins", nights[1].headline())
    }

    @Test fun `no game is kept before its first song`() {
        val host = oneGame("Dave")
        host.say("""{"t":"endGame"}""")
        host.say("""{"t":"restart"}""")
        assertTrue(nights.isEmpty())
    }

    @Test fun `a game's songs so far come back with the room`() {
        val host = oneGame("Dave")
        host.say("""{"t":"award","playerId":"${idOf("Dave")}"}""")
        val again = Room("ABCD", clock = { now }, store = store)
        again.restore()
        assertEquals(listOf("Song 0"), again.state.played.map { it.name })
        assertEquals(room.state.nightId, again.state.nightId)
    }

    @Test fun `a forgotten game stays forgotten when it carries on`() {
        val host = oneGame("Dave")
        host.say("""{"t":"award","playerId":"${idOf("Dave")}"}""")
        host.say("""{"t":"endGame"}""")
        val first = nights.single().id
        room.forgetNight(first)
        host.say("""{"t":"backToGenre"}""")
        playOn(host, first = 1)
        host.say("""{"t":"reveal"}""")
        host.say("""{"t":"endGame"}""")
        val later = nights.last()
        assertNotEquals(first, later.id)
        assertEquals(listOf("Song 1"), later.songs.map { it.name })
        // Back to the lobby doesn't bring the first back either.
        host.say("""{"t":"restart"}""")
        assertTrue(nights.none { it.id == first && it.songs.size > 1 })
    }

    @Test fun `a song left with wrong guesses on it is kept as skipped, one without isn't`() {
        val host = oneGame("Dave")
        host.say("""{"t":"dock","playerId":"${idOf("Dave")}"}""")
        host.say("""{"t":"next","index":0}""")
        room.queueTrack(song(1))
        host.say("""{"t":"next","index":1}""")
        room.queueTrack(song(2))
        host.say("""{"t":"award","playerId":"${idOf("Dave")}"}""")
        host.say("""{"t":"endGame"}""")
        val songs = nights.single().songs
        assertEquals(listOf("Song 0", "Song 2"), songs.map { it.name })
        assertTrue(songs[0].skipped)
        assertEquals(mapOf("Dave" to 1), songs[0].misses)
        assertFalse(songs[1].skipped)
        // The board and the songs agree: −5 + 15.
        assertEquals(10, nights.single().players.single { it.name == "Dave" }.score)
    }

    @Test fun `stopping mid-song keeps that song's wrong guesses`() {
        val host = oneGame("Dave")
        host.say("""{"t":"dock","playerId":"${idOf("Dave")}"}""")
        host.say("""{"t":"endGame"}""")
        assertTrue(nights.single().songs.single().skipped)
    }

    @Test fun `a cue from a game already left can't end the next one`() {
        val host = oneGame("Dave")
        host.say("""{"t":"next","index":0}""")
        host.say("""{"t":"backToGenre"}""")
        // The old cue reports late, while the host is picking music again.
        room.endQueue()
        assertFalse(room.state.queueEnded)
        playOn(host, first = 3)
        assertEquals(Phase.ROUND, room.state.phase)
        // A second Play after the first song is up changes nothing.
        host.say("""{"t":"start"}""")
        assertEquals(Phase.ROUND, room.state.phase)
        assertEquals(listOf("t3"), room.state.queue.map { it.id })
    }

    /* ---- taking back a mis-tap ---- */

    private fun score(name: String) = room.state.players.single { it.name == name }.score
    private fun FakePeer.scoring(t: String, name: String) =
        say("""{"t":"$t","playerId":"${room.state.players.single { it.name == name }.id}"}""")

    /** A One Phone round with Dave and Priya on the list. */
    private fun onePhoneRound(): FakePeer {
        val host = inRound("one-phone")
        host.say("""{"t":"addRoster","name":"Dave"}""")
        host.say("""{"t":"addRoster","name":"Priya"}""")
        return host
    }

    @Test fun `an award to the wrong name goes back to the clue, for the right one`() {
        val host = onePhoneRound()
        host.say("""{"t":"extend"}""")
        host.scoring("award", "Dave")
        assertEquals(Phase.REVEAL, room.state.phase)
        host.say("""{"t":"undo","of":1}""")
        assertEquals(Phase.ROUND, room.state.phase)
        assertEquals(0, score("Dave"))
        assertNull(room.state.round!!.winnerId)
        assertNull(room.state.round!!.awarded)
        // The same rung, so the right name takes the same prize, and the song is kept once.
        host.scoring("award", "Priya")
        assertEquals(10, score("Priya"))
        assertEquals(listOf("Priya"), room.state.played.map { it.winner })
    }

    @Test fun `a wrong guess taken back leaves no mark, and can be given again at once`() {
        val host = onePhoneRound()
        host.scoring("dock", "Dave")
        host.say("""{"t":"undo","of":1}""")
        assertEquals(0, score("Dave"))
        assertTrue(room.state.round!!.misses.isEmpty())
        assertEquals(Phase.ROUND, room.state.phase)
        host.scoring("dock", "Dave")
        assertEquals(-5, score("Dave"))
    }

    @Test fun `undo takes back one tap at a time, and a double-tap only one`() {
        val host = onePhoneRound()
        host.scoring("dock", "Dave")
        now += 5_000
        host.scoring("dock", "Dave")
        host.scoring("award", "Priya")
        host.say("""{"t":"undo","of":3}""")
        host.say("""{"t":"undo","of":3}""")
        assertEquals(0, score("Priya"))
        assertEquals(-10, score("Dave"))
        now += 2_000
        host.say("""{"t":"undo","of":2}""")
        assertEquals(-5, score("Dave"))
        assertEquals(1, room.state.round!!.misses.values.single())
    }

    @Test fun `a double-tap on undo takes back one, even once the screen has caught up`() {
        val host = onePhoneRound()
        host.scoring("dock", "Dave")
        host.scoring("dock", "Priya")
        now += 5_000
        host.say("""{"t":"undo","of":2}""")
        // The second tap of the pair: by now the button says there is one left to undo.
        now += 200
        host.say("""{"t":"undo","of":1}""")
        assertEquals(0, score("Priya"))
        assertEquals(-5, score("Dave"))
        // A tap meant as a second undo comes later than that, and counts.
        now += 1_000
        host.say("""{"t":"undo","of":1}""")
        assertEquals(0, score("Dave"))
    }

    @Test fun `a clock set back mid-game doesn't refuse the next wrong guess or undo`() {
        val host = onePhoneRound()
        host.scoring("dock", "Dave")
        now += 5_000
        host.say("""{"t":"undo","of":1}""")
        host.scoring("dock", "Dave")
        assertEquals(-5, score("Dave"))
        now -= 3_600_000
        host.scoring("dock", "Dave")
        assertEquals(-10, score("Dave"))
        host.say("""{"t":"undo","of":2}""")
        assertEquals(-5, score("Dave"))
    }

    @Test fun `nobody got it can be taken back when somebody did`() {
        val host = onePhoneRound()
        host.say("""{"t":"reveal"}""")
        assertEquals(1, room.state.played.size)
        host.say("""{"t":"undo","of":1}""")
        assertEquals(Phase.ROUND, room.state.phase)
        assertTrue(room.state.played.isEmpty())
        host.scoring("award", "Dave")
        assertEquals(15, score("Dave"))
    }

    @Test fun `next settles a song's scores for good`() {
        val host = onePhoneRound()
        host.scoring("award", "Dave")
        host.say("""{"t":"next","index":0}""")
        host.say("""{"t":"undo"}""")
        room.queueTrack(song(1))
        host.say("""{"t":"undo"}""")
        assertEquals(15, score("Dave"))
        assertEquals(1, room.state.played.size)
    }

    @Test fun `undo is the host's alone`() {
        val host = inRound()
        val guest = join("Dave")
        host.say("""{"t":"award","playerId":"${guest.id}"}""")
        guest.say("""{"t":"undo"}""")
        assertEquals(15, score("Dave"))
    }

    @Test fun `a mis-tap can still be taken back after the app comes back`() {
        val host = onePhoneRound()
        host.scoring("award", "Dave")
        val again = Room("ABCD", clock = { now }, store = store, newId = { "q${++ids}" })
        assertTrue(again.restore())
        assertEquals(1, again.state.round!!.scored.size)
        assertTrue(again.state.round!!.scored.single().recorded)
    }

    @Test fun `someone who turns up mid-game joins on nothing and can score`() {
        val host = onePhoneRound()
        host.scoring("award", "Dave")
        host.say("""{"t":"addRoster","name":"Zoe"}""")
        assertEquals(0, score("Zoe"))
        host.say("""{"t":"next","index":0}""")
        room.queueTrack(song(1))
        host.scoring("award", "Zoe")
        assertEquals(15, score("Zoe"))
        host.say("""{"t":"endGame"}""")
        assertEquals(setOf("Host", "Dave", "Priya", "Zoe"), nights.single().players.map { it.name }.toSet())
    }

    @Test fun `the night's songs reach the host once it's over, and nobody before`() {
        val host = inRound()
        val guest = join("Dave")
        host.say("""{"t":"award","playerId":"${guest.id}"}""")
        assertNull(host.view().songs)
        host.say("""{"t":"endGame"}""")
        assertEquals(listOf("Song 0"), host.view().songs!!.map { it.name })
        assertNull(guest.view().songs)
    }
}
