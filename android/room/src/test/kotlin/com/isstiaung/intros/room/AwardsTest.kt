package com.isstiaung.intros.room

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AwardsTest {
    private val four = listOf("Dave", "Priya", "Meera", "Tarun")
    private var n = 0

    private fun won(by: String?, clueMs: Long = 5_000, misses: Map<String, Int> = emptyMap(), skipped: Boolean = false) =
        PlayedSong("Song ${++n}", "Artist", winner = by, clueMs = clueMs, misses = misses, at = 0, skipped = skipped)

    private fun List<Award>.of(title: String) = find { it.title == title }

    @Test fun `no songs, no awards`() {
        assertTrue(awards(four, emptyList()).isEmpty())
        assertTrue(awards(emptyList(), listOf(won("Dave", 3_000))).isEmpty())
    }

    @Test fun `fastest ear goes to the most songs at three seconds`() {
        val got = awards(four, listOf(won("Dave", 3_000), won("Priya", 3_000), won("Dave", 3_000), won("Meera"))).of("Fastest ear")!!
        assertEquals("Dave", got.who)
        assertEquals("Named 2 songs from the first three seconds", got.why)
        assertEquals("Named 1 song from the first three seconds", awards(four, listOf(won("Dave", 3_000))).of("Fastest ear")!!.why)
    }

    @Test fun `two can share an award, three can't, nor can everyone`() {
        val two = listOf(won("Dave", 3_000), won("Priya", 3_000))
        assertEquals("Dave and Priya", awards(four, two).of("Fastest ear")!!.who)
        assertTrue(awards(four, two).of("Fastest ear")!!.why.endsWith(" each"))
        assertNull(awards(four, two + won("Meera", 3_000)).of("Fastest ear"))
        assertNull(awards(listOf("Dave", "Priya"), two).of("Fastest ear"))
    }

    @Test fun `a run is broken by a song nobody got, not by a skipped one`() {
        val skip = won(null, misses = mapOf("Meera" to 1), skipped = true)
        assertEquals("Got 3 songs in a row", awards(four, listOf(won("Dave"), won("Dave"), skip, won("Dave"))).of("On a roll")!!.why)
        assertNull(awards(four, listOf(won("Dave"), won("Dave"), won(null), won("Dave"))).of("On a roll"))
    }

    @Test fun `never wrong passes over anyone who missed`() {
        val songs = listOf(won("Dave", misses = mapOf("Dave" to 1)), won("Dave"), won("Dave"), won("Priya"), won("Priya"))
        assertEquals("Priya", awards(four, songs).of("Never wrong")!!.who)
    }

    @Test fun `slow burner counts the long clues`() {
        val songs = listOf(won("Meera", 15_000), won("Meera", 30_000), won("Dave", 10_000), won("Dave", 10_000))
        assertEquals("Meera", awards(four, songs).of("Slow burner")!!.who)
    }

    @Test fun `trigger happy counts every wrong guess, skipped songs too`() {
        val songs = listOf(won("Dave", misses = mapOf("Priya" to 2, "Meera" to 1)), won(null, misses = mapOf("Priya" to 1), skipped = true))
        val got = awards(four, songs).of("Trigger happy")!!
        assertEquals("Priya", got.who)
        assertEquals("3 wrong guesses", got.why)
    }

    @Test fun `the room is stumped by the song with the most wrong guesses`() {
        val songs = listOf(won(null, 30_000), won(null, 10_000, mapOf("Dave" to 2, "Priya" to 1)), won("Dave"))
        val got = awards(four, songs).of("Stumped the room")!!
        assertEquals(songs[1].name, got.who)
        assertEquals("Artist · 3 wrong guesses", got.why)
        assertEquals("Artist · not a single guess", awards(four, songs.take(1)).of("Stumped the room")!!.why)
        // Given up on early with no guesses: passed over, not stumped.
        assertNull(awards(four, listOf(won(null, 3_000))).of("Stumped the room"))
    }

    @Test fun `a board of one wins no awards, since everyone would share them`() {
        val songs = listOf(won("Dave", 3_000), won("Dave", 3_000), won("Dave", 3_000))
        assertTrue(awards(listOf("Dave"), songs).none { it.who == "Dave" })
        // With someone to beat, the same songs earn them.
        assertEquals("Dave", awards(listOf("Dave", "Priya"), songs).of("Fastest ear")!!.who)
    }

    @Test fun `a name no longer on the board wins nothing`() {
        assertNull(awards(four, listOf(won("Zoe", 3_000))).of("Fastest ear"))
    }
}
