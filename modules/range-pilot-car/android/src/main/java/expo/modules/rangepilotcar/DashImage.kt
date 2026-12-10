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
 * The picture of the main car screen: the battery as a ring with its % in the
 * middle, over a quiet landscape that fades out as the car goes faster.
 *
 * Android Auto gives an app's picture a fixed box of about a third of the
 * screen, whatever size is sent (tried up to 1200 dp), so the picture carries
 * one thing only and the numbers are the car's own text rows beside it.
 * Nothing moves in it; the car does not allow animation.
 */
object DashImage {
  /** the grid everything is laid out on */
  private const val SIZE = 960
  private const val PIXELS = 720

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
  private const val COLD = 0xFF7DD3FC.toInt()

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
   * @param usablePct battery above the reserve: the colour of the ring
   * @param speedBand 0..3, see [speedBand]
   */
  fun draw(
    batteryPct: Long,
    usablePct: Double,
    speedBand: Int,
    charging: Boolean,
    battTemp: String = "",
    battTone: String = ""
  ): Bitmap {
    val bmp = Bitmap.createBitmap(PIXELS, PIXELS, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    c.scale(PIXELS / SIZE.toFloat(), PIXELS / SIZE.toFloat())
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    val bold = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    val w = SIZE.toFloat()

    // dark tile, so everything reads the same on a light (day) car theme
    val clip = Path()
    clip.addRoundRect(RectF(0f, 0f, w, w), 80f, 80f, Path.Direction.CW)
    c.save()
    c.clipPath(clip)
    c.drawColor(BG)
    c.translate(0f, 120f)
    landscape(c, p, FADE[Math.max(0, Math.min(3, speedBand))])
    c.restore()

    val cx = w / 2
    val cy = w / 2
    val r = 370f
    val color = RingImage.ringColor(usablePct)
    val oval = RectF(cx - r, cy - r, cx + r, cy + r)
    p.style = Paint.Style.STROKE
    p.strokeWidth = 76f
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

    // "49%" in the middle, the % sign smaller
    p.style = Paint.Style.FILL
    p.typeface = bold
    p.color = TEXT
    p.textAlign = Paint.Align.LEFT
    val number = pct.toString()
    p.textSize = if (number.length >= 3) 250f else 310f
    val nw = p.measureText(number)
    val big = p.textSize
    p.textSize = big * 0.46f
    val sw = p.measureText("%")
    val left = cx - (nw + sw + 8f) / 2
    val base = cy + big * 0.35f
    c.drawText("%", left + nw + 8f, base, p)
    p.textSize = big
    c.drawText(number, left, base, p)
    if (battTemp.isEmpty()) {
      if (charging) bolt(c, p, cx - 55f, cy + 170f, 110f, GREEN)
      return bmp
    }
    // battery temperature in the lower part of the ring, in its colour; the charging bolt moves up beside the number's foot
    if (charging) bolt(c, p, cx - 36f, cy + 118f, 72f, GREEN)
    p.typeface = bold
    p.textAlign = Paint.Align.CENTER
    p.color = when (battTone) {
      "cold" -> COLD
      "warm" -> AMBER
      "hot" -> RED
      else -> GREEN
    }
    p.textSize = 58f
    // never wider than the ring leaves room for at that height
    while (p.measureText(battTemp) > 430f && p.textSize > 36f) p.textSize -= 2f
    c.drawText(battTemp, cx, cy + 252f, p)
    p.textAlign = Paint.Align.LEFT
    return bmp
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
