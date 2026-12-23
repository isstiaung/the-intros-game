package com.isstiaung.intros.room

/** A prize for how someone played, not just how much they scored. */
data class Award(
    val title: String,
    /** A player, two who tied, or for the room's own award, a song. */
    val who: String,
    val why: String,
)

/** The short clue, and where a clue starts to count as a long one. */
private val SHORT_CLUE_MS = LADDER.first().ms
private const val LONG_CLUE_MS = 15_000L

/**
 * The night's awards, from its songs. Each is given only when it says
 * something: there has to be enough of it, and no more than two may share it,
 * nor everyone playing. A short or quiet game may earn none.
 */
fun awards(players: List<String>, songs: List<PlayedSong>): List<Award> {
    // Left without an answer: nobody won it, and nobody failed to.
    val answered = songs.filter { !it.skipped }
    val right = players.associateWith { name -> answered.filter { it.winner == name } }
    // Wrong guesses on a skipped song still cost points, so they still count.
    val wrong = players.associateWith { name -> songs.sumOf { it.misses[name] ?: 0 } }

    fun give(title: String, tally: Map<String, Int>, atLeast: Int, why: (Int) -> String): Award? {
        val top = tally.values.maxOrNull() ?: return null
        if (top < atLeast) return null
        val names = tally.filterValues { it == top }.keys.toList()
        // "Everyone" includes a board of one: its only player would win the lot.
        if (names.size > 2 || names.size == players.size) return null
        return Award(title, names.joinToString(" and "), why(top) + if (names.size > 1) " each" else "")
    }

    val stumper = answered
        .filter { it.winner == null && (it.misses.isNotEmpty() || it.clueMs >= LADDER.last().ms) }
        .maxWithOrNull(compareBy({ it.misses.values.sum() }, { it.clueMs }))

    return listOfNotNull(
        give("Fastest ear", right.mapValues { (_, won) -> won.count { it.clueMs <= SHORT_CLUE_MS } }, 1) {
            "Named ${count(it, "song")} from the first three seconds"
        },
        give("On a roll", players.associateWith { longestRun(it, answered) }, 3) { "Got $it songs in a row" },
        give("Never wrong", right.filterKeys { wrong[it] == 0 }.mapValues { it.value.size }, 2) { "$it right, none wrong" },
        give("Slow burner", right.mapValues { (_, won) -> won.count { it.clueMs >= LONG_CLUE_MS } }, 2) {
            "Got ${count(it, "song")} off the longest clues"
        },
        give("Trigger happy", wrong, 2) { count(it, "wrong guess", "wrong guesses") },
        stumper?.let {
            val misses = it.misses.values.sum()
            Award(
                "Stumped the room", it.name,
                listOf(it.artist, if (misses > 0) count(misses, "wrong guess", "wrong guesses") else "not a single guess")
                    .filter(String::isNotBlank).joinToString(" · "),
            )
        },
    )
}

private fun count(n: Int, one: String, many: String = one + "s") = "$n ${if (n == 1) one else many}"

/** The most songs in a row this player got. One nobody got breaks the run. */
private fun longestRun(name: String, songs: List<PlayedSong>): Int {
    var best = 0
    var run = 0
    for (song in songs) {
        run = if (song.winner == name) run + 1 else 0
        best = maxOf(best, run)
    }
    return best
}
