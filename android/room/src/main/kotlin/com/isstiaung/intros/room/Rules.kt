package com.isstiaung.intros.room

import java.text.Normalizer
import java.util.Locale

/*
 * The game's rules, as in src/game/rules.ts. Kept in step with the web app's
 * copy so a room on the host's phone plays exactly as the Cloudflare one did.
 */

data class Rung(val ms: Long, val points: Int, val label: String)

/**
 * How much of the track the room has heard, and what a correct guess is worth
 * at that point. The host walks down this ladder while nobody can get it, so
 * the prize shrinks as the clue grows.
 */
val LADDER = listOf(
    Rung(3_000, 15, "3 seconds"),
    Rung(5_000, 10, "5 seconds"),
    Rung(10_000, 7, "10 seconds"),
    Rung(15_000, 5, "15 seconds"),
    Rung(30_000, 2, "the lot"),
)

/** Docked for a wrong guess, at any rung of the ladder. */
const val POINTS_WRONG = -5

const val ROUNDS_PER_GAME = 20
val ROUND_COUNTS = listOf(5, 10, 15, 20, 30, 50)
const val MAX_ROUNDS = 50
const val MAX_PLAYERS = 12
const val NAME_MAX = 16
const val ROOM_CODE_LENGTH = 4

fun clampRounds(n: Double?): Int {
    val v = if (n == null || !n.isFinite()) ROUNDS_PER_GAME else kotlin.math.floor(n).toInt()
    return v.coerceIn(5, MAX_ROUNDS)
}

/**
 * The only messages a guest seat may send. Everything else is the host's, and
 * the room checks this set once, before the switch, so a new host-only message
 * cannot ship unguarded.
 */
val GUEST_MESSAGES = setOf("hello", "ping", "claim", "vote", "buzz")

/** Close codes for a socket that must not come back; the client stops reconnecting on these. */
object RoomClose {
    const val REMOVED = 4000
    const val EXPIRED = 4001
    const val NO_ROOM = 4002
    const val FULL = 4003
    /** Someone already has that name. Not final: the client asks for another and joins again. */
    const val NAME_TAKEN = 4004
}

/** How far each tap of Skip intro moves the clue into the song, and the furthest it goes. */
const val SKIP_STEP_MS = 5_000L
const val SKIP_MAX_MS = 60_000L

fun pointsAtStage(stage: Int): Int = LADDER[minOf(stage, LADDER.size - 1)].points
fun clipMsAtStage(stage: Int): Long = LADDER[minOf(stage, LADDER.size - 1)].ms
fun isLastRung(stage: Int): Boolean = stage >= LADDER.size - 1

/** Everyone on the top score, or nobody when the top score is nothing. */
fun winners(players: List<Player>): List<Player> {
    if (players.isEmpty()) return emptyList()
    val top = players.maxOf { it.score }
    if (top <= 0) return emptyList()
    return players.filter { it.score == top }
}

/** "Dave wins", "Dave and Priya tie", or "Nobody wins". */
fun winnerHeadline(players: List<Player>): String {
    val names = winners(players).map { it.name }
    return when (names.size) {
        0 -> "Nobody wins"
        1 -> "${names[0]} wins"
        else -> "${names.dropLast(1).joinToString(", ")} and ${names.last()} tie"
    }
}

/** Unambiguous alphabet: no O/0, I/1, S/5 to shout across a noisy room. */
private const val CODE_ALPHABET = "ABCDEFGHJKLMNPQRTUVWXYZ2346789"

fun makeRoomCode(rand: () -> Double = Math::random): String =
    buildString { repeat(ROOM_CODE_LENGTH) { append(CODE_ALPHABET[(rand() * CODE_ALPHABET.length).toInt()]) } }

fun normaliseCode(raw: String): String =
    raw.uppercase(Locale.ROOT).replace(Regex("[^A-Z0-9]"), "").take(ROOM_CODE_LENGTH)

/** Room for a full name of emoji families, but not for a name stacked with accents. */
private const val NAME_UNITS_MAX = NAME_MAX * 4

/** A UTF-16 prefix that never ends on a dangling high surrogate. */
private fun unitsPrefix(text: String, units: Int): String {
    val cut = text.take(units)
    return if (cut.isNotEmpty() && Character.isHighSurrogate(cut.last())) cut.dropLast(1) else cut
}

/**
 * Up to sixteen of what people see as characters. Capping by UTF-16 units cut
 * emoji in half and could strand an accent away from its letter.
 */
/**
 * Whitespace as JavaScript's \s has it: Unicode spaces included. Spelled out,
 * since Android's regex engine rejects the (?U) flag the JVM would use, and
 * crashed on it.
 */
private val SPACES = Regex("[\\s\\p{Z}\\uFEFF]+")

fun cleanName(raw: String?): String {
    if (raw == null) return ""
    val text = raw.replace(SPACES, " ").trim()
    val name = StringBuilder()
    var count = 0
    for (g in graphemes(text)) {
        if (count == NAME_MAX) break
        if (name.length + g.length > NAME_UNITS_MAX) {
            // A single grapheme wider than the whole budget still yields a name, truncated.
            if (name.isEmpty()) name.append(unitsPrefix(g, NAME_UNITS_MAX))
            break
        }
        name.append(g)
        count++
    }
    return name.toString().trim()
}

/** One of each name per room, whatever the case: "dave" joining beside "Dave" is the same person. */
fun sameName(a: String, b: String): Boolean =
    Normalizer.normalize(a, Normalizer.Form.NFC).lowercase(Locale.ROOT) ==
        Normalizer.normalize(b, Normalizer.Form.NFC).lowercase(Locale.ROOT)

/** What a joiner who gave no name is called. Numbered, because names are one per room. */
fun defaultName(taken: List<String>): String {
    var n = 1
    while (true) {
        val name = if (n == 1) "Player" else "Player $n"
        if (taken.none { sameName(it, name) }) return name
        n++
    }
}
