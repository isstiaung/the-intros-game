package com.isstiaung.intros.ui

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.isstiaung.intros.R

/*
 * The web game's look (src/app/globals.css), so the host's phone shows the
 * same game: its colours, its three fonts, its chunky pill buttons and
 * panels with hard drop shadows, and its backdrop.
 */

val Ink = Color(0xFF140B29)
val Ink2 = Color(0xFF231143)
val Ink3 = Color(0xFF2E1857)
val Shock = Color(0xFFFF2E88)
val Volt = Color(0xFF00E5D0)
val Sun = Color(0xFFFFD23F)
val Bone = Color(0xFFFFF3E4)
val Dim = Color(0xFFA794C8)

/** Bungee: the display face, on every button, score and title. */
val BungeeFont = FontFamily(Font(R.font.bungee))

/** Space Grotesk, a variable font: body text and names. */
@OptIn(ExperimentalTextApi::class)
val GroteskFont = FontFamily(
    Font(R.font.space_grotesk, FontWeight.Normal, variationSettings = FontVariation.Settings(FontVariation.weight(400))),
    Font(R.font.space_grotesk, FontWeight.Medium, variationSettings = FontVariation.Settings(FontVariation.weight(500))),
    Font(R.font.space_grotesk, FontWeight.Bold, variationSettings = FontVariation.Settings(FontVariation.weight(700))),
)

/** Space Mono: eyebrows, pills, the ladder's rungs, the hint. */
val MonoFont = FontFamily(Font(R.font.space_mono, FontWeight.Normal), Font(R.font.space_mono_bold, FontWeight.Bold))

val Body = TextStyle(fontFamily = GroteskFont, fontSize = 16.sp, color = Bone, lineHeight = 22.sp)
val Muted = Body.copy(color = Dim, fontSize = 14.sp, lineHeight = 19.sp)
val Tiny = Muted.copy(fontSize = 12.5.sp, lineHeight = 17.sp)
val DisplayText = TextStyle(fontFamily = BungeeFont, fontSize = 26.sp, color = Bone, lineHeight = 28.sp)

private val colors = darkColorScheme(
    primary = Shock, onPrimary = Ink, secondary = Volt, onSecondary = Ink, tertiary = Sun,
    background = Ink, onBackground = Bone, surface = Ink2, onSurface = Bone, surfaceVariant = Ink3,
    onSurfaceVariant = Dim, error = Shock,
)

@Composable
fun IntrosTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = colors, typography = Typography(bodyLarge = Body, bodyMedium = Body), content = content)
}

/** Whether the phone asks for less motion (animations switched off in developer or accessibility settings). */
@Composable
fun reducedMotion(): Boolean {
    val context = LocalContext.current
    return remember {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

/* ---- surfaces ---------------------------------------------------------- */

/** The web's backdrop: ink, a pink wash from the top, a teal one from the bottom corner, and ben-day dots. */
fun Modifier.backdrop(): Modifier = this
    .background(Ink)
    .drawBehind {
        drawRect(
            Brush.radialGradient(
                listOf(Shock.copy(alpha = 0.22f), Color.Transparent),
                center = Offset(size.width * 0.5f, 0f), radius = size.maxDimension * 0.55f,
            ),
        )
        drawRect(
            Brush.radialGradient(
                listOf(Volt.copy(alpha = 0.14f), Color.Transparent),
                center = Offset(size.width * 0.85f, size.height * 0.9f), radius = size.maxDimension * 0.5f,
            ),
        )
        val step = 14.dp.toPx()
        val dots = ArrayList<Offset>()
        var y = step / 2
        while (y < size.height) {
            var x = step / 2
            while (x < size.width) {
                dots += Offset(x, y)
                x += step
            }
            y += step
        }
        drawPoints(dots, PointMode.Points, Bone.copy(alpha = 0.06f), strokeWidth = 1.5.dp.toPx(), cap = StrokeCap.Round)
    }

/** A hard drop shadow the shape of the thing, nudged straight down, as the web's --pop. */
fun Modifier.hardShadow(dy: Dp, shape: Shape, color: Color = Color.Black.copy(alpha = 0.5f)): Modifier =
    if (dy.value <= 0f) this else this.drawBehind {
        val outline = shape.createOutline(size, layoutDirection, this)
        translate(top = dy.toPx()) { drawOutline(outline, color) }
    }

/** A dashed outline: the web's roster tabs, jumpable rungs and hint box. */
fun Modifier.dashedBorder(width: Dp, color: Color, radius: Dp): Modifier = this.drawBehind {
    val w = width.toPx()
    drawRoundRect(
        color = color,
        topLeft = Offset(w / 2, w / 2),
        size = androidx.compose.ui.geometry.Size(size.width - w, size.height - w),
        cornerRadius = CornerRadius(radius.toPx()),
        style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(w * 2.4f, w * 1.6f))),
    )
}

private val PanelShape = RoundedCornerShape(18.dp)

/** The web's .panel: ink-2, a thick ink edge, rounded, with the big hard shadow. */
@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .hardShadow(6.dp, PanelShape, Color.Black.copy(alpha = 0.55f))
            .background(Ink2, PanelShape)
            .border(3.dp, Ink, PanelShape)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        content = content,
    )
}

/** Small, spaced-out capitals in Space Mono over a section: the web's .eyebrow. */
@Composable
fun Eyebrow(text: String, modifier: Modifier = Modifier, color: Color = Dim) {
    Text(text.uppercase(), modifier, style = TextStyle(fontFamily = MonoFont, fontSize = 11.sp, letterSpacing = 0.22.em, color = color))
}

enum class Tone { PLAIN, GO, HOT, GOLD }

/** The web's .pill: a small rounded label in Space Mono capitals. */
@Composable
fun Pill(text: String, tone: Tone = Tone.PLAIN, modifier: Modifier = Modifier, maxLines: Int = 1) {
    val (bg, fg) = when (tone) {
        Tone.PLAIN -> Ink3 to Bone
        Tone.GO -> Volt to Ink
        Tone.HOT -> Shock to Ink
        Tone.GOLD -> Sun to Ink
    }
    Text(
        text.uppercase(),
        modifier.background(bg, RoundedCornerShape(50)).padding(horizontal = 12.dp, vertical = 5.dp),
        style = TextStyle(fontFamily = MonoFont, fontSize = 11.sp, letterSpacing = 0.14.em, color = fg),
        maxLines = maxLines,
    )
}

/** The web's .notice: a pink-edged box for things the host should know. */
@Composable
fun Notice(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .background(Shock.copy(alpha = 0.14f), RoundedCornerShape(12.dp))
            .border(2.dp, Shock, RoundedCornerShape(12.dp))
            .padding(horizontal = 16.dp, vertical = 13.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

/* ---- buttons ----------------------------------------------------------- */

enum class Kind { BONE, GO, HOT, GOLD, GHOST, OUTLINE }

/**
 * The web's .btn: a pill with a thick ink edge and a hard shadow it sinks
 * into when pressed, its label in Bungee capitals. GO is teal, HOT pink,
 * GOLD yellow, GHOST an outline with no shadow, and OUTLINE the ghost in
 * ink, for the leader's yellow tab, where the bone one vanished.
 * A disabled button loses its shadow but stays where it is, level with
 * whatever's beside it. `tight` trims the sides, for buttons sharing a row.
 */
@Composable
fun Btn(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: Kind = Kind.BONE,
    enabled: Boolean = true,
    big: Boolean = false,
    small: Boolean = false,
    tight: Boolean = false,
) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val shape = RoundedCornerShape(50)
    val ghost = kind == Kind.GHOST || kind == Kind.OUTLINE
    val sunk = pressed && enabled
    val (bg, fg) = when (kind) {
        Kind.BONE -> Bone to Ink
        Kind.GO -> Volt to Ink
        Kind.HOT -> Shock to Ink
        Kind.GOLD -> Sun to Ink
        Kind.GHOST -> Color.Transparent to Bone
        Kind.OUTLINE -> Color.Transparent to Ink
    }
    val shadow = if (ghost || sunk || !enabled) 0.dp else if (small) 3.dp else 4.dp
    Box(
        modifier
            .alpha(if (enabled) 1f else 0.4f)
            .offset(y = if (sunk && !ghost) 4.dp else 0.dp)
            .defaultMinSize(minHeight = if (small) 36.dp else 44.dp)
            .hardShadow(shadow, shape)
            .background(bg, shape)
            .border(if (small) 2.dp else 3.dp, if (kind == Kind.GHOST) Ink3 else Ink, shape)
            .clickable(interactionSource = source, indication = null, enabled = enabled, onClick = onClick)
            .padding(
                horizontal = if (tight) 10.dp else if (big) 32.dp else if (small) 13.dp else 22.dp,
                vertical = if (big) 18.dp else if (small) 6.dp else 13.dp,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text.uppercase(),
            style = TextStyle(
                fontFamily = BungeeFont,
                fontSize = if (big) 17.sp else if (small) 12.sp else 14.5.sp,
                color = fg,
                textAlign = TextAlign.Center,
            ),
        )
    }
}

/** The web's .field: an ink well with a thick ink-3 edge that turns teal when focused. */
@Composable
fun Field(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    onDone: () -> Unit = {},
    enabled: Boolean = true,
    /** When the field loses focus: tapping elsewhere is as good as Done. */
    onBlur: () -> Unit = {},
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    val style = TextStyle(fontFamily = MonoFont, fontSize = 16.sp, color = Bone)
    BasicTextField(
        value = value,
        onValueChange = onChange,
        enabled = enabled,
        singleLine = true,
        textStyle = style,
        cursorBrush = SolidColor(Volt),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
        modifier = modifier
            .onFocusChanged {
                if (focused && !it.isFocused) onBlur()
                focused = it.isFocused
            }
            .background(Ink, shape)
            .border(3.dp, if (focused) Volt else Ink3, shape)
            .padding(horizontal = 18.dp, vertical = 14.dp),
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Text(placeholder, style = style.copy(color = Dim))
                inner()
            }
        },
    )
}

/* ---- motion ------------------------------------------------------------ */

/** The web's .enter: a section fades in and settles 6dp down, once, when it first shows. */
@Composable
fun Modifier.enter(key: Any? = Unit): Modifier {
    val still = reducedMotion()
    val t = remember(key) { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(key) { t.animateTo(1f, tween(220)) }
    return this.graphicsLayer {
        alpha = t.value
        translationY = (1f - t.value) * -6.dp.toPx()
    }
}

private val SlamEasing = CubicBezierEasing(0.22f, 1.4f, 0.4f, 1f)

/** The web's .slam: the reveal card and the winner land with a thump. */
@Composable
fun Modifier.slam(key: Any? = Unit): Modifier {
    val still = reducedMotion()
    val t = remember(key) { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(key) { t.animateTo(1f, tween(320, easing = SlamEasing)) }
    return this.graphicsLayer {
        val s = 0.86f + 0.14f * t.value
        scaleX = s
        scaleY = s
        rotationZ = -1.5f * (1f - t.value)
        alpha = (t.value * 3f).coerceAtMost(1f)
    }
}

/** The web's .pop: a number that's just changed swells and settles. */
@Composable
fun Modifier.pop(key: Any?): Modifier {
    val still = reducedMotion()
    val t = remember { Animatable(1f) }
    var first by remember { mutableStateOf(true) }
    LaunchedEffect(key) {
        if (first || still) {
            first = false
            return@LaunchedEffect
        }
        t.snapTo(1.3f)
        t.animateTo(1f, tween(340))
    }
    return this.graphicsLayer {
        scaleX = t.value
        scaleY = t.value
    }
}
