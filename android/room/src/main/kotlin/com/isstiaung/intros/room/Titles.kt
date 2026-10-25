package com.isstiaung.intros.room

import java.text.BreakIterator
import java.util.Locale

/*
 * Song titles as the room shows them, after src/lib/spotify.ts and
 * src/lib/hint.ts. Players' apps add their own noise to a title: Spotify's
 * reissues say " - 2011 Remaster", Amazon's say "[Explicit]", film songs say
 * '(From "…")'. The answer card shows the song's own name.
 */

/*
 * The web app's patterns, with \s, \d and \b written out. The same three
 * meant different things on the Mac's JVM (ASCII-only \s), on Android's ICU
 * (Unicode \d and \b) and in JavaScript, so a title could come out three
 * ways. These match what JavaScript does.
 */
/** JavaScript's \s: ASCII whitespace and every Unicode space. */
private const val S = """[\t\n\x0B\f\r\p{Z}\uFEFF]"""
/** JavaScript's \b at the end of an ASCII keyword. */
private const val WORD_END = """(?![A-Za-z0-9_])"""

/** Reissue noise at the end of a title, as the web app strips it. */
private val VERSION_SUFFIX = Regex(
    """(?:$S+[-–—]$S+|$S*[(\[]$S*)([0-9]{4}$S*)?([0-9]+(st|nd|rd|th)$S+)?(digital$S+)?(remaster(ed)?|mono|stereo|album version|single version|radio edit|single edit|radio version|deluxe|expanded|anniversary|edition|bonus track)$WORD_END[^)\]]*[)\]]?$S*$""",
    RegexOption.IGNORE_CASE,
)

/**
 * The "[Explicit]" and "[Clean]" Amazon adds and Spotify never did, only as a
 * whole bracket: "(Clean Bandit Remix)" is a credit, not a tag.
 */
private val EXPLICIT_TAG = Regex("""$S*[(\[]$S*(?:explicit|clean)(?:$S+version)?$S*[)\]]$S*$""", RegexOption.IGNORE_CASE)

/** A title without its reissue noise, which can come stacked: " - Mono (2011 Remaster)". */
fun cleanTitle(name: String): String {
    var out = name
    repeat(3) {
        val next = out.replace(EXPLICIT_TAG, "").replace(VERSION_SUFFIX, "").trim()
        if (next == out || next.isEmpty()) return out.ifEmpty { name }
        out = next
    }
    return out.ifEmpty { name }
}

/**
 * Billing a title carries besides the song's own name: "(feat. …)", "[feat …]",
 * " - feat …", "(with …)", and the '(From "…")' that film songs come with.
 * Each keyword has to end as a word, so "(Without You)" is left alone.
 */
private const val CREDIT =
    """$S*(?:[(\[]$S*(?:(?:feat|ft|featuring|with)$WORD_END\.?|from$S+["“”'‘’])[^)\]]*[)\]]|$S+[-–—]$S+(?:feat|ft|featuring)$WORD_END\.?[^()\[\]]*)"""
private val TRAILING_CREDITS = Regex("(?:$CREDIT)+$", RegexOption.IGNORE_CASE)

/** A title without the billing trailing off its end. */
fun withoutCredits(title: String): String = title.replace(TRAILING_CREDITS, "").trim().ifEmpty { title }

/** The title the hint works from: billing isn't the song's name. */
fun hintTitle(title: String): String = withoutCredits(title)

/** Whether a character is worth hiding: it holds a letter or a digit. Tested per grapheme. */
private val HIDEABLE = Regex("""[\p{L}\p{N}]""")

/** Apostrophes inside a word join it ("Don't") rather than splitting it. */
private val JOINER = Regex("""['’]""")

/** Viramas that join the consonant after them into one conjunct (Unicode's Indic_Conjunct_Break linkers). */
private val LINKERS = setOf('\u094D', '\u09CD', '\u0ACD', '\u0B4D', '\u0C4D', '\u0D4D')

/**
 * The characters a reader sees, by the rules of Unicode's segmentation, plus
 * the one rule older segmenters lack (Unicode 15.1's GB9c): a virama joins the
 * consonant after it, so "प्यार" is two characters, as a reader sees it and as
 * the browser counted it, not three.
 */
fun graphemes(text: String): List<String> {
    val it = BreakIterator.getCharacterInstance(Locale.ROOT).apply { setText(text) }
    val out = mutableListOf<String>()
    var start = it.first()
    var end = it.next()
    while (end != BreakIterator.DONE) {
        val g = text.substring(start, end)
        val last = out.lastOrNull()
        if (last != null && last.last() in LINKERS && Character.isLetter(g[0]) &&
            Character.UnicodeBlock.of(g[0]) == Character.UnicodeBlock.of(last.last())
        ) {
            out[out.lastIndex] = last + g
        } else {
            out += g
        }
        start = end
        end = it.next()
    }
    return out
}

fun isHideable(c: String): Boolean = HIDEABLE.containsMatchIn(c)

/**
 * The order a title's characters come uncovered: the first letter of every
 * word before anything else, since word starts help a host check a shouted
 * guess most while giving away least. Then the rest, left to right.
 */
fun revealOrder(chars: List<String>): List<Int> {
    val starts = mutableListOf<Int>()
    val rest = mutableListOf<Int>()
    chars.forEachIndexed { i, c ->
        if (!isHideable(c)) return@forEachIndexed
        val prev = chars.getOrNull(i - 1)
        val joined = prev != null && JOINER.containsMatchIn(prev) && i >= 2 && isHideable(chars[i - 2])
        if (i == 0 || (prev != null && !isHideable(prev) && !joined)) starts += i else rest += i
    }
    return starts + rest
}

/** The title with all but `shown` of its letters covered, in reveal order. */
fun hinted(title: String, shown: Int): String {
    val chars = graphemes(hintTitle(title))
    val visible = revealOrder(chars).take(shown).toSet()
    return chars.mapIndexed { i, c -> if (!isHideable(c) || i in visible) c else "_" }.joinToString("")
}
