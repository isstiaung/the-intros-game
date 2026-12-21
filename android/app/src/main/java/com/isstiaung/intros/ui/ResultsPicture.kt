package com.isstiaung.intros.ui

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.text.format.DateFormat
import android.widget.Toast
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.core.content.FileProvider
import androidx.core.content.res.ResourcesCompat
import com.isstiaung.intros.R
import com.isstiaung.intros.room.Award
import com.isstiaung.intros.room.Player
import com.isstiaung.intros.room.winnerHeadline
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale

/*
 * The night as a picture for the group chat: who won, the board and the
 * awards, in the game's own look. Drawn rather than screenshotted, so it's
 * the same on every phone, however long the board, and has no buttons in it.
 */

private const val WIDTH = 1080
private const val EDGE = 72f
private const val ROW = 84f
private const val AWARD = 158f

/** Draws the picture and opens the share sheet on it. The host picks who sees it; nothing is sent by the app. */
suspend fun shareResults(context: Context, board: List<Player>, prizes: List<Award>) {
    val shared = runCatching {
        val uri = withContext(Dispatchers.IO) {
            val folder = File(context.cacheDir, "share").apply { mkdirs() }
            val file = File(folder, "the-intros-game.png")
            val picture = drawResults(context, board, prizes)
            file.outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
            picture.recycle()
            FileProvider.getUriForFile(context, "${context.packageName}.share", file)
        }
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
            // The share sheet's preview reads the picture through this.
            clipData = ClipData.newRawUri(null, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(send, null))
    }
    shared.onFailure {
        if (it is kotlinx.coroutines.CancellationException) throw it
        android.util.Log.e("Share", "the results picture failed", it)
        Toast.makeText(context, "Couldn't make the picture. Try again.", Toast.LENGTH_SHORT).show()
    }
}

/** Drawn twice: once on nothing, to learn how tall it comes out, then for real. */
internal fun drawResults(context: Context, board: List<Player>, prizes: List<Award>, now: Long = System.currentTimeMillis()): Bitmap {
    val pen = Pen(context)
    val scratch = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    val height = pen.night(Canvas(scratch), board, prizes, now).toInt()
    scratch.recycle()
    val picture = Bitmap.createBitmap(WIDTH, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(picture)
    pen.backdrop(canvas, height.toFloat())
    pen.night(canvas, board, prizes, now)
    return picture
}

private class Pen(context: Context) {
    private val bungee = ResourcesCompat.getFont(context, R.font.bungee)
    private val grotesk = ResourcesCompat.getFont(context, R.font.space_grotesk)
    private val mono = ResourcesCompat.getFont(context, R.font.space_mono)

    private fun display(size: Float, color: Color) = text(size, color).apply { typeface = bungee }
    private fun label(size: Float, color: Color) = text(size, color).apply { typeface = mono; letterSpacing = 0.18f }
    private fun body(size: Float, color: Color, weight: Int) = text(size, color).apply {
        typeface = grotesk
        fontVariationSettings = "'wght' $weight"
    }

    private fun text(size: Float, color: Color) = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = size
        this.color = color.toArgb()
    }

    private fun fill(color: Color) = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color.toArgb() }

    /** One line, cut short with an ellipsis if it's wider than there's room for. */
    private fun Canvas.line(words: String, x: Float, y: Float, paint: TextPaint, room: Float) {
        drawText(TextUtils.ellipsize(words, paint, room, TextUtils.TruncateAt.END).toString(), x, y, paint)
    }

    fun backdrop(canvas: Canvas, height: Float) {
        val w = WIDTH.toFloat()
        canvas.drawColor(Ink.toArgb())
        fun wash(color: Color, alpha: Float, x: Float, y: Float, radius: Float) = canvas.drawRect(
            0f, 0f, w, height,
            Paint().apply { shader = RadialGradient(x, y, radius, color.copy(alpha = alpha).toArgb(), color.copy(alpha = 0f).toArgb(), Shader.TileMode.CLAMP) },
        )
        wash(Shock, 0.24f, w * 0.5f, 0f, w * 1.1f)
        wash(Volt, 0.14f, w * 0.85f, height * 0.92f, w)
        val dot = fill(Bone.copy(alpha = 0.06f))
        var y = 20f
        while (y < height) {
            var x = 20f
            while (x < w) {
                canvas.drawCircle(x, y, 2.2f, dot)
                x += 40f
            }
            y += 40f
        }
    }

    /** Everything but the backdrop, top to bottom. Returns how tall it came to. */
    fun night(canvas: Canvas, board: List<Player>, prizes: List<Award>, now: Long): Float {
        val room = WIDTH - EDGE * 2
        var y = EDGE + 24f

        val day = DateFormat.format(DateFormat.getBestDateTimePattern(Locale.getDefault(), "EEEdMMMyyyy"), now).toString()
        canvas.line("THE INTROS GAME", EDGE, y, label(27f, Dim), room * 0.6f)
        canvas.drawText(day, WIDTH - EDGE, y, label(27f, Dim).apply { textAlign = Paint.Align.RIGHT; letterSpacing = 0f })
        y += 50f

        // A twelve-way tie is a long headline: it steps down until it fits in three lines.
        val headline = winnerHeadline(board).uppercase()
        var size = 104f
        var lines: StaticLayout
        while (true) {
            lines = StaticLayout.Builder.obtain(headline, 0, headline.length, display(size, Sun), room.toInt())
                .setAlignment(Layout.Alignment.ALIGN_NORMAL).setLineSpacing(0f, 0.95f).setIncludePad(false).build()
            if (lines.lineCount <= 3 || size <= 40f) break
            size -= 8f
        }
        canvas.save()
        canvas.translate(EDGE, y)
        // The wordmark's misprint: a pink and a teal copy, out of register.
        for ((dx, color) in listOf(-6f to Shock, 6f to Volt, 0f to Sun)) {
            canvas.save()
            canvas.translate(dx, -dx * 0.6f)
            lines.paint.color = color.toArgb()
            lines.draw(canvas)
            canvas.restore()
        }
        canvas.restore()
        y += lines.height + 44f

        val ranked = board.sortedByDescending { it.score }
        val top = ranked.firstOrNull()?.score ?: 0
        for (p in ranked) {
            val lead = top > 0 && p.score == top
            canvas.drawRoundRect(EDGE, y, WIDTH - EDGE, y + ROW - 12f, 20f, 20f, fill(if (lead) Sun else Ink2))
            val ink = if (lead) Ink else Bone
            val score = "${p.score}".replace('-', '−')
            val points = display(38f, ink)
            val base = y + (ROW - 12f) / 2 + 13f
            canvas.drawText(score, WIDTH - EDGE - 28f - points.measureText(score), base, points)
            canvas.line(p.name, EDGE + 28f, base, body(38f, ink, 700), room - 56f - points.measureText(score) - 24f)
            y += ROW
        }

        if (prizes.isNotEmpty()) {
            y += 36f
            val rule = Paint().apply { shader = LinearGradient(EDGE, 0f, WIDTH - EDGE, 0f, Shock.toArgb(), Volt.toArgb(), Shader.TileMode.CLAMP) }
            canvas.drawRect(EDGE, y, WIDTH - EDGE, y + 6f, rule)
            y += 62f
            for (prize in prizes) {
                canvas.line(prize.title.uppercase(), EDGE, y, label(27f, Volt), room)
                canvas.line(prize.who, EDGE, y + 50f, display(42f, Bone), room)
                canvas.line(prize.why, EDGE, y + 92f, body(31f, Dim, 500), room)
                y += AWARD
            }
            y -= 40f
        }
        y += 60f
        canvas.line("intros-game.isstiaung.me", EDGE, y, label(27f, Dim).apply { letterSpacing = 0.04f }, room)
        return y + EDGE
    }
}
