package expo.modules.rangepilotcar

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import java.util.Locale

/**
 * The picture of the main car screen: the range dial on top and four tiles
 * below it — battery on arrival, battery as ten bars, consumption and the km
 * one gets per 10 % of battery — over a quiet landscape that fades out as the
 * car goes faster.
 *
 * Android Auto shows an app one square picture next to its own text rows, at
 * the picture's own size in dp. 480 dp turned out small on a large car screen,
 * so the size is chosen per car (see RangeScreen.pictureDp) and the picture is
 * drawn at the car screen's density.
 * (All measures below are on a 960 grid, scaled when drawing.)
 * Nothing moves in it; the car does not allow animation.
 */
object DashImage {
  /** the grid everything is laid out on */
  private const val SIZE = 960
  /** a picture larger than this is not sharper on any car screen, only heavier to hand over */
  private const val MAX_PIXELS = 1440

  private const val BG = 0xFF111418.toInt()
  private const val TRACK = 0xFF2B3036.toInt()
  private const val CARD = 0xFF1D2126.toInt()
  private const val TEXT = 0xFFF2F5F7.toInt()
  private const val DIM = 0xFF9AA3AA.toInt()
  private const val GREEN = 0xFF34D17A.toInt()
  private const val AMBER = 0xFFF59E0B.toInt()
  private const val RED = 0xFFEF4444.toInt()
  private const val YELLOW = 0xFFFFB02E.toInt()
  private const val BAR_OFF = 0xFF33383E.toInt()

  private const val FAR = 0xFF1C212A.toInt()
  private const val SNOW = 0xFF323A47.toInt()
  private const val MID = 0xFF222935.toInt()
  private const val NEAR = 0xFF283040.toInt()
  private const val ROAD = 0xFF3A4556.toInt()

  /** How much of the landscape shows in each speed band (see [speedBand]). */
  private val FADE = doubleArrayOf(1.0, 0.7, 0.4, 0.0)

  /** 0: up to 50 km/h, 1: to 90, 2: to 130, 3: faster. */
  fun speedBand(kmh: Double): Int {
    return if (kmh < 50) 0 else if (kmh < 90) 1 else if (kmh < 130) 2 else 3
  }

  private fun mix(a: Int, b: Int, t: Double): Int {
    val k = Math.max(0.0, Math.min(1.0, t))
    val r = Math.round(Color.red(a) + (Color.red(b) - Color.red(a)) * k).toInt()
    val g = Math.round(Color.green(a) + (Color.green(b) - Color.green(a)) * k).toInt()
    val bl = Math.round(Color.blue(a) + (Color.blue(b) - Color.blue(a)) * k).toInt()
    return Color.rgb(r, g, bl)
  }

  /** Green when the arrival is comfortable, yellow below the reserve, red when the battery would be empty. */
  fun arrivalColor(arrivalPct: Double, status: String): Int {
    return if (arrivalPct <= 0.0) RED else if (status == "ok") GREEN else YELLOW
  }

  /**
   * @param arrivalPct battery left at the destination, or null without a destination
   * @param speedBand 0..3, see [speedBand]
   */
  fun draw(
    rangeKm: Long,
    batteryPct: Long,
    usablePct: Double,
    consumption: Double,
    per10Km: Long,
    reserve: Int,
    speedBand: Int,
    charging: Boolean,
    arrivalPct: Double?,
    arrivalStatus: String,
    /** side of the picture on the car screen, in dp */
    sizeDp: Int,
    /** density of the car screen */
    dpi: Int
  ): Bitmap {
    // sizeDp at the car's density; past MAX_PIXELS the density is lowered instead, the size on screen stays
    var density = Math.max(120, Math.min(640, dpi))
    var pixels = Math.round(sizeDp * density / 160f)
    if (pixels > MAX_PIXELS) {
      density = Math.max(120, Math.round(MAX_PIXELS * 160f / sizeDp))
      pixels = Math.round(sizeDp * density / 160f)
    }
    val bmp = Bitmap.createBitmap(pixels, pixels, Bitmap.Config.ARGB_8888)
    bmp.density = density
    val c = Canvas(bmp)
    c.scale(pixels / SIZE.toFloat(), pixels / SIZE.toFloat())
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    val bold = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    val normal = Typeface.create(Typeface.DEFAULT, Typeface.NORMAL)
    val w = SIZE.toFloat()

    // dark tile, so everything reads the same on a light (day) car theme
    val clip = Path()
    clip.addRoundRect(RectF(0f, 0f, w, w), 80f, 80f, Path.Direction.CW)
    c.save()
    c.clipPath(clip)
    c.drawColor(BG)
    landscape(c, p, FADE[Math.max(0, Math.min(3, speedBand))])
    c.restore()

    // ---- dial ----
    val cx = 480f
    val cy = 318f
    val r = 216f
    val color = RingImage.ringColor(usablePct)
    val oval = RectF(cx - r, cy - r, cx + r, cy + r)
    p.style = Paint.Style.STROKE
    p.strokeWidth = 40f
    p.strokeCap = Paint.Cap.BUTT
    p.color = TRACK
    c.drawArc(oval, 0f, 360f, false, p)
    val pct = Math.max(0L, Math.min(100L, batteryPct))
    if (pct > 0) {
      p.color = color
      p.strokeCap = Paint.Cap.ROUND
      c.drawArc(oval, -90f, 360f * pct / 100f, false, p)
      p.strokeCap = Paint.Cap.BUTT
    }

    p.style = Paint.Style.FILL
    p.textAlign = Paint.Align.CENTER
    p.typeface = bold
    p.color = TEXT
    val km = Math.max(0L, rangeKm).toString()
    p.textSize = if (km.length >= 4) 150f else 196f
    c.drawText(km, cx, cy + 52f, p)
    p.typeface = normal
    p.color = DIM
    p.textSize = 44f
    c.drawText("km range", cx, cy + 108f, p)
    p.typeface = bold
    p.color = color
    p.textSize = 36f
    c.drawText(if (reserve > 0) "to $reserve% reserve" else "to 0%", cx, cy + 158f, p)

    // ---- tiles ----
    val m = 28f
    val gap = 16f
    val tw = (w - 2 * m - gap) / 2
    val th = 146f
    val y1 = 606f
    val y2 = y1 + th + gap
    val x2 = m + tw + gap
    val icon = 58f
    val barColor = if (pct >= 20) GREEN else if (pct >= 10) AMBER else RED

    if (arrivalPct != null) {
      val ac = arrivalColor(arrivalPct, arrivalStatus)
      tile(c, p, m, y1, tw, th, mix(BG, ac, 0.2), ac)
      pin(c, p, m + 22f, y1 + (th - icon) / 2, icon, ac, mix(BG, ac, 0.2))
      p.style = Paint.Style.FILL
      p.typeface = normal
      p.textAlign = Paint.Align.LEFT
      p.color = ac
      p.textSize = 32f
      c.drawText("Arrival", m + 22f + icon + 12f, y1 + th / 2 + 11f, p)
      value(c, p, m, y1, tw, th, Math.max(0L, Math.round(arrivalPct)).toString() + "%", null, ac, 76f, bold, normal)

      tile(c, p, x2, y1, tw, th, CARD, 0)
      bars(c, p, x2 + 24f, y1 + (th - 66f) / 2, 16f, 66f, 6f, pct, barColor)
      if (charging) bolt(c, p, x2 + 24f + 214f + 8f, y1 + (th - 44f) / 2, 44f, GREEN)
      value(c, p, x2, y1, tw, th, "$pct%", null, TEXT, 60f, bold, normal)
    } else {
      // no destination: the battery takes the whole row
      val full = w - 2 * m
      tile(c, p, m, y1, full, th, CARD, 0)
      bars(c, p, m + 30f, y1 + (th - 70f) / 2, 34f, 70f, 12f, pct, barColor)
      if (charging) {
        val bx = m + 30f + 448f + 18f
        bolt(c, p, bx, y1 + (th - 52f) / 2, 52f, GREEN)
        p.style = Paint.Style.FILL
        p.typeface = normal
        p.textAlign = Paint.Align.LEFT
        p.color = GREEN
        p.textSize = 34f
        c.drawText("Charging", bx + 50f, y1 + th / 2 + 12f, p)
      }
      value(c, p, m, y1, full, th, "$pct%", null, TEXT, 76f, bold, normal)
    }

    tile(c, p, m, y2, tw, th, CARD, 0)
    bolt(c, p, m + 22f, y2 + (th - icon) / 2, icon, GREEN)
    value(c, p, m, y2, tw, th, String.format(Locale.US, "%.1f", consumption), "kWh", TEXT, 68f, bold, normal)

    tile(c, p, x2, y2, tw, th, CARD, 0)
    road(c, p, x2 + 22f, y2 + (th - icon) / 2, icon, GREEN)
    value(c, p, x2, y2, tw, th, per10Km.toString(), "km/10%", TEXT, 68f, bold, normal)
    return bmp
  }

  // ---- pieces ----

  private fun tile(c: Canvas, p: Paint, x: Float, y: Float, w: Float, h: Float, fill: Int, border: Int) {
    val rect = RectF(x, y, x + w, y + h)
    p.style = Paint.Style.FILL
    p.color = fill
    c.drawRoundRect(rect, 30f, 30f, p)
    if (border != 0) {
      rect.inset(2f, 2f)
      p.style = Paint.Style.STROKE
      p.strokeWidth = 4f
      p.color = border
      c.drawRoundRect(rect, 28f, 28f, p)
      p.style = Paint.Style.FILL
    }
  }

  /** The number at the right edge of a tile, with a small unit after it. */
  private fun value(
    c: Canvas, p: Paint, x: Float, y: Float, w: Float, h: Float,
    text: String, unit: String?, color: Int, size: Float, bold: Typeface, normal: Typeface
  ) {
    var right = x + w - 26f
    val base = y + h / 2 + size * 0.36f
    p.style = Paint.Style.FILL
    p.textAlign = Paint.Align.RIGHT
    if (unit != null) {
      p.typeface = normal
      p.color = DIM
      p.textSize = 30f
      c.drawText(unit, right, base, p)
      right -= p.measureText(unit) + 12f
    }
    p.typeface = bold
    p.color = color
    p.textSize = size
    c.drawText(text, right, base, p)
  }

  /** Ten bars, one per 10 % of battery; the one in progress is drawn dimmer. */
  private fun bars(c: Canvas, p: Paint, x: Float, y: Float, bw: Float, bh: Float, gap: Float, pct: Long, color: Int) {
    val full = (pct / 10).toInt()
    val part = pct - full * 10
    p.style = Paint.Style.FILL
    for (i in 0 until 10) {
      p.color = if (i < full) color else if (i == full && part >= 3) mix(BAR_OFF, color, 0.45) else BAR_OFF
      val l = x + i * (bw + gap)
      c.drawRoundRect(RectF(l, y, l + bw, y + bh), 5f, 5f, p)
    }
  }

  /** Icons are drawn on a 32-unit grid, scaled to [s] px. */
  private fun bolt(c: Canvas, p: Paint, x: Float, y: Float, s: Float, color: Int) {
    val k = s / 32f
    val path = Path()
    path.moveTo(x + 18.5f * k, y + 2f * k)
    path.lineTo(x + 7f * k, y + 18f * k)
    path.lineTo(x + 14.5f * k, y + 18f * k)
    path.lineTo(x + 13f * k, y + 30f * k)
    path.lineTo(x + 25f * k, y + 13.5f * k)
    path.lineTo(x + 17.5f * k, y + 13.5f * k)
    path.close()
    p.style = Paint.Style.FILL
    p.color = color
    c.drawPath(path, p)
  }

  private fun pin(c: Canvas, p: Paint, x: Float, y: Float, s: Float, color: Int, inside: Int) {
    val k = s / 32f
    val stroke = Math.max(3f, 2.6f * k)
    // the point
    val tip = Path()
    tip.moveTo(x + 9.5f * k, y + 20f * k)
    tip.lineTo(x + 22.5f * k, y + 20f * k)
    tip.lineTo(x + 16f * k, y + 29f * k)
    tip.close()
    p.style = Paint.Style.FILL
    p.color = color
    c.drawPath(tip, p)
    // the head, hollow
    p.color = inside
    c.drawCircle(x + 16f * k, y + 14f * k, 9f * k - stroke / 2, p)
    p.style = Paint.Style.STROKE
    p.strokeWidth = stroke
    p.color = color
    c.drawCircle(x + 16f * k, y + 14f * k, 9f * k - stroke / 2, p)
    c.drawCircle(x + 16f * k, y + 14f * k, 3.2f * k - stroke / 2, p)
    p.style = Paint.Style.FILL
  }

  private fun road(c: Canvas, p: Paint, x: Float, y: Float, s: Float, color: Int) {
    val k = s / 32f
    p.style = Paint.Style.STROKE
    p.strokeWidth = 2.8f * k
    p.strokeCap = Paint.Cap.ROUND
    p.color = color
    c.drawLine(x + 11f * k, y + 5f * k, x + 4f * k, y + 27f * k, p)
    c.drawLine(x + 21f * k, y + 5f * k, x + 28f * k, y + 27f * k, p)
    for (top in floatArrayOf(6f, 14f, 22f)) {
      c.drawLine(x + 16f * k, y + top * k, x + 16f * k, y + (top + 4f) * k, p)
    }
    p.strokeCap = Paint.Cap.BUTT
    p.style = Paint.Style.FILL
  }

  /**
   * Mountains, two rows of hills and a winding road, in dark blue-greys.
   * Drawn on an 800-wide sketch, placed with x * 1.2 and y * 1.2 + 70.
   * [strength] 1 = fully there, 0 = not drawn.
   */
  private fun landscape(c: Canvas, p: Paint, strength: Double) {
    if (strength <= 0.0) return
    c.save()
    c.translate(0f, 70f)
    c.scale(1.2f, 1.2f)
    p.style = Paint.Style.FILL

    val far = Path()
    far.moveTo(0f, 250f)
    far.lineTo(90f, 170f)
    far.lineTo(160f, 215f)
    far.lineTo(260f, 130f)
    far.lineTo(350f, 210f)
    far.lineTo(450f, 150f)
    far.lineTo(560f, 230f)
    far.lineTo(660f, 160f)
    far.lineTo(800f, 240f)
    far.lineTo(800f, 760f)
    far.lineTo(0f, 760f)
    far.close()
    p.color = mix(BG, FAR, strength)
    c.drawPath(far, p)

    val snow = Path()
    snow.moveTo(260f, 130f)
    snow.lineTo(292f, 158f)
    snow.lineTo(276f, 160f)
    snow.lineTo(260f, 148f)
    snow.lineTo(246f, 162f)
    snow.lineTo(228f, 158f)
    snow.close()
    snow.moveTo(450f, 150f)
    snow.lineTo(476f, 172f)
    snow.lineTo(462f, 174f)
    snow.lineTo(450f, 164f)
    snow.lineTo(438f, 176f)
    snow.lineTo(424f, 170f)
    snow.close()
    p.color = mix(BG, SNOW, strength)
    c.drawPath(snow, p)

    val mid = Path()
    mid.moveTo(0f, 300f)
    mid.cubicTo(120f, 240f, 220f, 250f, 330f, 290f)
    mid.cubicTo(440f, 330f, 560f, 330f, 800f, 260f)
    mid.lineTo(800f, 760f)
    mid.lineTo(0f, 760f)
    mid.close()
    p.color = mix(BG, MID, strength)
    c.drawPath(mid, p)

    val near = Path()
    near.moveTo(0f, 370f)
    near.cubicTo(150f, 320f, 300f, 330f, 430f, 365f)
    near.cubicTo(560f, 400f, 680f, 400f, 800f, 340f)
    near.lineTo(800f, 760f)
    near.lineTo(0f, 760f)
    near.close()
    p.color = mix(BG, NEAR, strength)
    c.drawPath(near, p)

    val road = Path()
    road.moveTo(330f, 440f)
    road.cubicTo(380f, 400f, 470f, 390f, 440f, 350f)
    road.cubicTo(415f, 318f, 350f, 320f, 372f, 292f)
    road.cubicTo(385f, 276f, 410f, 272f, 420f, 262f)
    road.lineTo(426f, 262f)
    road.cubicTo(420f, 276f, 400f, 282f, 392f, 294f)
    road.cubicTo(378f, 318f, 450f, 318f, 480f, 352f)
    road.cubicTo(520f, 396f, 440f, 410f, 430f, 440f)
    road.close()
    p.color = mix(BG, ROAD, strength)
    c.drawPath(road, p)
    c.restore()
  }

  /** A heartbeat line, the button to the Diagnostics screen, 96 x 96 px. */
  fun pulseIcon(): Bitmap {
    val bmp = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    p.style = Paint.Style.STROKE
    p.strokeCap = Paint.Cap.ROUND
    p.strokeJoin = Paint.Join.ROUND
    p.strokeWidth = 9f
    p.color = Color.WHITE
    val path = Path()
    path.moveTo(8f, 52f)
    path.lineTo(28f, 52f)
    path.lineTo(38f, 24f)
    path.lineTo(54f, 76f)
    path.lineTo(64f, 52f)
    path.lineTo(88f, 52f)
    c.drawPath(path, p)
    return bmp
  }

  /** The power symbol of the OBD button, 96 x 96 px. */
  fun powerIcon(on: Boolean): Bitmap {
    val s = 96f
    val bmp = Bitmap.createBitmap(s.toInt(), s.toInt(), Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    p.style = Paint.Style.STROKE
    p.strokeCap = Paint.Cap.ROUND
    p.strokeWidth = 9f
    p.color = if (on) GREEN else Color.WHITE
    val r = 30f
    c.drawArc(RectF(s / 2 - r, s / 2 - r + 4f, s / 2 + r, s / 2 + r + 4f), -55f, 290f, false, p)
    c.drawLine(s / 2, 14f, s / 2, 46f, p)
    return bmp
  }
}
