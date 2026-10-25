package com.isstiaung.intros

import com.isstiaung.intros.room.Night
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File

/**
 * Every game the phone has run, newest first, in history.json. A game that
 * finishes again after "Another round, same scores" replaces its earlier
 * entry, so each game is there once, as it last ended. Nothing leaves the phone.
 */
class History(private val file: File) {
    private val json = Json { ignoreUnknownKeys = true }
    private val list = ListSerializer(Night.serializer())
    private val _games = MutableStateFlow(load())
    val games: StateFlow<List<Night>> = _games

    private fun load(): List<Night> =
        runCatching { json.decodeFromString(list, file.readText()) }.getOrDefault(emptyList())

    @Synchronized
    fun keep(night: Night) = update(_games.value.filter { it.id != night.id } + night)

    @Synchronized
    fun forget(id: String) = update(_games.value.filter { it.id != id })

    private fun update(games: List<Night>) {
        val kept = games.sortedByDescending { it.endedAt }.take(KEEP)
        _games.value = kept
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeText(json.encodeToString(list, kept))
        tmp.renameTo(file)
    }

    private companion object {
        /** Years of Friday nights; past this the oldest go. */
        const val KEEP = 500
    }
}
