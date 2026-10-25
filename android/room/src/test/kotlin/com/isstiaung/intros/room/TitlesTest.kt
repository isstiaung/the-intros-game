package com.isstiaung.intros.room

import org.junit.Assert.assertEquals
import org.junit.Test

class TitlesTest {
    @Test fun `reissue noise comes off, stacked or not`() {
        assertEquals("Paint It Black", cleanTitle("Paint It Black - Mono"))
        assertEquals("Paint It Black", cleanTitle("Paint It Black - Mono (2011 Remaster)"))
        assertEquals("Hey Jude", cleanTitle("Hey Jude - Remastered 2015"))
        assertEquals("Uncle Pen", cleanTitle("Uncle Pen - Single Version"))
    }

    @Test fun `Amazon's explicit tag comes off, the film billing stays for the card`() {
        assertEquals("AAAHH MEN!", cleanTitle("AAAHH MEN! [Explicit]"))
        assertEquals("""Move - Yeh Ishq Ishq (From "Dhurandhar")""", cleanTitle("""Move - Yeh Ishq Ishq (From "Dhurandhar") [Explicit]"""))
    }

    @Test fun `hints work from the song's own name`() {
        assertEquals("Rang De Lal (Oye Oye)", hintTitle("""Rang De Lal (Oye Oye) (From "Dhurandhar The Revenge")"""))
        assertEquals("Without You", hintTitle("Without You"))
        assertEquals("Stay", hintTitle("Stay (feat. Justin Bieber)"))
    }

    @Test fun `word starts come uncovered first, and an apostrophe joins a word`() {
        assertEquals("D____ L___ B___ i_ A____", hinted("Don't Look Back in Anger", 5).replace("'", "_"))
        assertEquals("D__'_ L___", hinted("Don't Look", 2))
        assertEquals("Do_'_ L___", hinted("Don't Look", 3))
    }

    @Test fun `titles clean up the same on any engine`() {
        assertEquals("Song", cleanTitle("Song - Remastered 2011"))
        assertEquals("Song", cleanTitle("Song\u00a0-\u00a0Remastered 2011"))
        assertEquals("Song", withoutCredits("Song (From \"Film\")"))
        assertEquals("Rather Be (Clean Bandit Remix)", cleanTitle("Rather Be (Clean Bandit Remix)"))
        assertEquals("Song", cleanTitle("Song (Clean Version)"))
    }

    @Test fun `a conjunct is one letter`() {
        assertEquals(listOf("प्या", "र"), graphemes("प्यार"))
        assertEquals("__", hinted("प्यार", 0))
    }
}
