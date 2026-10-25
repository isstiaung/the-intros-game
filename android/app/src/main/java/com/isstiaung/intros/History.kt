package com.isstiaung.intros

import android.util.AtomicFile
import com.isstiaung.intros.room.Night
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import java.io.File

/**
 * Every game the phone has run, newest first, in history.json. A game that
 * finishes again after "Another round, same scores" replaces its earlier
 * entry, so each game is there once, as it last ended. Nothing leaves the phone.
 *
 * The file is written whole or not at all. A game that won't read is left
 * out rather than losing the rest, and a file that won't read at all is kept
 * aside before anything is written over it.
 */
class History(private val file: File) {
    private val atomic = AtomicFile(file)
    private val json = Json { ignoreUnknownKeys = true }
    private val list = ListSerializer(Night.serializer())
    private val _games = MutableStateFlow(load())
    val games: StateFlow<List<Night>> = _games

    private fun load(): List<Night> {
        if (!file.exists()) return emptyList()
        val entries = runCatching { json.parseToJsonElement(String(atomic.readFully())) as JsonArray }.getOrNull()
        if (entries == null) {
            keepAside(file)
            return emptyList()
        }
        val games = entries.mapNotNull { runCatching { json.decodeFromJsonElement(Night.serializer(), it) }.getOrNull() }
        if (games.size < entries.size) keepAside(file)
        return games
    }

    @Synchronized
    fun keep(night: Night) = update(_games.value.filter { it.id != night.id } + night)

    @Synchronized
    fun forget(id: String) = update(_games.value.filter { it.id != id })

    private fun update(games: List<Night>) {
        val kept = games.sortedByDescending { it.endedAt }.take(KEEP)
        _games.value = kept
        writeAtomically(atomic, json.encodeToString(list, kept))
    }

    private companion object {
        /** Years of Friday nights; past this the oldest go. */
        const val KEEP = 500
    }
}
