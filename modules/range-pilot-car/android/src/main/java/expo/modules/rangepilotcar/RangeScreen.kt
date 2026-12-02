package expo.modules.rangepilotcar

import android.os.Handler
import android.os.Looper
import androidx.car.app.CarContext
import androidx.car.app.CarToast
import androidx.car.app.Screen
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarIcon
import androidx.car.app.model.Pane
import androidx.car.app.model.PaneTemplate
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import androidx.core.graphics.drawable.IconCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import java.util.Locale

/**
 * The main car screen: one picture with the range dial, battery on arrival,
 * battery, consumption and the km you get per 10 % of battery (DashImage),
 * the OBD switch in the corner, the reserve choice and "Can I make it?".
 */
class RangeScreen(carContext: CarContext) : Screen(carContext), DefaultLifecycleObserver {
  private val main = Handler(Looper.getMainLooper())
  private var shownKey = ""
  private var imageKey = ""
  private var image: CarIcon? = null
  private var obdIconOn: Boolean? = null
  private var obdIcon: CarIcon? = null

  /** Redraw when the numbers the phone app hands over have changed. */
  private val tick = object : Runnable {
    override fun run() {
      if (key(CarStore.read(carContext)) != shownKey) invalidate()
      main.postDelayed(this, CHECK_MS)
    }
  }

  init {
    lifecycle.addObserver(this)
  }

  override fun onStart(owner: LifecycleOwner) {
    main.removeCallbacks(tick)
    main.postDelayed(tick, CHECK_MS)
  }

  override fun onStop(owner: LifecycleOwner) {
    main.removeCallbacks(tick)
  }

  override fun onDestroy(owner: LifecycleOwner) {
    main.removeCallbacks(tick)
  }

  /** OBD as the button shows it: a tap on the car screen counts until the app has acted on it. */
  private fun obdShown(s: CarState?): String {
    val pending = CarStore.pendingObd(carContext)
    if (pending == "on") return "connecting"
    if (pending == "off") return "off"
    return s?.obdStatus ?: "off"
  }

  private fun key(s: CarState?): String {
    if (s == null) return "none"
    return Math.round(s.battery).toString() + "|" + Math.round(s.rangeKm) + "|" +
      String.format(Locale.US, "%.1f", s.consumption) + "|" + Math.round(s.usable) + "|" + s.driving +
      "|" + s.reserve + "|" + s.obd + "|" + CarStore.pendingReserve(carContext) +
      "|" + (s.dest?.place?.name ?: "") + "|" + Math.round(s.dest?.arrivalPct ?: 0.0) + "|" + (s.dest?.status ?: "") +
      "|" + Math.round(s.dest?.remainingKm ?: 0.0) +
      "|" + CarStore.pendingDestination(carContext).length +
      "|" + s.speedBand + "|" + s.charging + "|" + obdShown(s) + "|" + s.picSize
  }

  /**
   * Side of the picture in dp. The car shows it at its own size beside the
   * rows, so it is fitted to the screen: just under half the width, and the
   * height left between the header and the buttons. A size picked in Settings
   * wins. Also notes what the car reported, for the Settings screen.
   */
  private fun pictureSize(setting: Int): IntArray {
    val m = carContext.resources.displayMetrics
    val dpi = if (m.densityDpi > 0) m.densityDpi else 160
    val w = m.widthPixels * 160f / dpi
    val h = m.heightPixels * 160f / dpi
    val fitted = Math.round(Math.min(w * 0.45f, h - 230f))
    val dp = if (setting > 0) setting else Math.max(480, Math.min(1200, fitted))
    CarStore.setCarDisplay(
      carContext,
      String.format(Locale.US, "%d x %d dp, %d dpi, picture %d dp", Math.round(w), Math.round(h), dpi, dp)
    )
    return intArrayOf(dp, dpi)
  }

  @Suppress("DEPRECATION")
  override fun onGetTemplate(): Template {
    val state = CarStore.read(carContext)
    shownKey = key(state)
    val pane = Pane.Builder()

    if (state == null) {
      pane.addRow(
        Row.Builder()
          .setTitle("Open Range Pilot on your phone")
          .addText("Range and battery appear here once the app has run.")
          .build()
      )
    } else {
      val battery = Math.round(state.battery)
      val range = Math.round(Math.max(0.0, state.rangeKm))
      val per10 = Math.round(
        if (state.consumption > 0) state.capacityKwh * 0.1 / state.consumption * 100.0 else 0.0
      )
      val pending = CarStore.pendingReserve(carContext)
      val reserve = if (pending >= 0) pending else state.reserve
      val to = state.dest
      val showTo = to != null && !CarStore.pendingDestination(carContext).contains("\"clear\"")
      val reading = if (state.obd) "Live from the car (OBD)" else if (state.driving) "Estimated" else "No drive running"

      // The picture carries range, arrival, battery, consumption and km per 10 %.
      // Where the car cannot show a picture, the same goes into the rows.
      val icon = if (carContext.carAppApiLevel >= 4) {
        dash(
          range, battery, state.usable, state.consumption, per10, reserve, state.speedBand, state.charging,
          if (to != null && showTo) to.arrivalPct else null, to?.status ?: "ok", pictureSize(state.picSize)
        )
      } else {
        null
      }
      if (icon != null) {
        pane.setImage(icon)
        // the car wants at least one row: the destination, or how to add one
        if (to != null && showTo) {
          pane.addRow(row(to.place.name, distance(to.remainingKm) + " · " + duration(to.minutes)))
        } else {
          pane.addRow(row("No destination", "Add one with “Can I make it?”"))
        }
      } else {
        pane.addRow(row("Range", String.format(Locale.US, "%d km · %d%%", range, battery)))
        pane.addRow(
          row("Consumption", String.format(Locale.US, "%.1f kWh/100 km · %d km per 10%%", state.consumption, per10))
        )
        pane.addRow(row("Reserve", if (reserve > 0) "$reserve%" else "Off"))
        // at most four rows fit: the arrival line takes the place of the battery reading
        if (to != null && showTo) {
          val pct = Math.round(to.arrivalPct)
          pane.addRow(
            row(
              "Arrival",
              if (to.status == "no" && to.arrivalPct < 0) {
                to.place.name + " · not enough battery"
              } else {
                to.place.name + " · " + pct + "% on arrival"
              }
            )
          )
        } else {
          pane.addRow(row("Battery reading", reading))
        }
      }

      // Off -> 10% -> 20% -> Off; the phone app picks it up within a few seconds
      val next = if (reserve <= 0) 10 else if (reserve < 20) 20 else 0
      pane.addAction(
        Action.Builder()
          .setTitle(if (reserve > 0) "Reserve: $reserve%" else "Reserve: Off")
          .setOnClickListener {
            CarStore.setPendingReserve(carContext, next)
            invalidate()
          }
          .build()
      )
    }

    // "Can I make it?": the answer for the destination already set, or the search for one
    val dest = state?.dest
    val pendingDest = CarStore.pendingDestination(carContext)
    pane.addAction(
      Action.Builder()
        .setTitle("Can I make it?")
        .setOnClickListener {
          if (dest != null && !pendingDest.contains("\"clear\"")) {
            screenManager.push(DestinationResultScreen(carContext, dest.place))
          } else {
            screenManager.push(DestinationSearchScreen(carContext))
          }
        }
        .build()
    )

    // only the app's logo in the corner, and the OBD switch on the other side
    val template = PaneTemplate.Builder(pane.build()).setHeaderAction(Action.APP_ICON)
    if (state != null) {
      try {
        // the way to the Diagnostics screen (an icon; the car allows one button with text here), then the OBD switch
        template.setActionStrip(ActionStrip.Builder().addAction(diagAction()).addAction(obdAction(state)).build())
      } catch (e: Exception) {
        try {
          template.setActionStrip(ActionStrip.Builder().addAction(obdAction(state)).build())
        } catch (e2: Exception) {
          // a car that does not take the buttons still gets the screen
        }
      }
    }
    return template.build()
  }

  /** The OBD switch: shows whether the battery is read from the car, a tap asks the phone app to connect or disconnect. */
  private fun obdAction(state: CarState): Action {
    val shown = obdShown(state)
    val on = shown == "connected"
    val action = Action.Builder()
      .setTitle(if (on) "OBD on" else if (shown == "connecting") "OBD…" else "OBD off")
      .setOnClickListener {
        val now = CarStore.read(carContext)
        if (now == null || !now.obdSetUp) {
          CarToast.makeText(carContext, "Connect your OBD adapter in Range Pilot on the phone first", CarToast.LENGTH_LONG).show()
        } else {
          val current = obdShown(now)
          val turnOn = !(current == "connected" || current == "connecting")
          CarStore.setPendingObd(carContext, if (turnOn) "on" else "off")
          CarToast.makeText(carContext, if (turnOn) "Connecting OBD…" else "OBD off", CarToast.LENGTH_SHORT).show()
          invalidate()
        }
      }
    val icon = powerIcon(on)
    if (icon != null) action.setIcon(icon)
    return action.build()
  }

  private var diagIcon: CarIcon? = null

  private fun diagAction(): Action {
    val icon = diagIcon ?: CarIcon.Builder(IconCompat.createWithBitmap(DashImage.pulseIcon())).build().also { diagIcon = it }
    return Action.Builder()
      .setIcon(icon)
      .setOnClickListener { screenManager.push(DiagnosticsScreen(carContext)) }
      .build()
  }

  private fun powerIcon(on: Boolean): CarIcon? {
    if (obdIconOn == on && obdIcon != null) return obdIcon
    return try {
      val icon = CarIcon.Builder(IconCompat.createWithBitmap(DashImage.powerIcon(on))).build()
      obdIcon = icon
      obdIconOn = on
      icon
    } catch (e: Exception) {
      null
    }
  }

  private fun row(title: String, value: String): Row {
    return Row.Builder().setTitle(title).addText(value).build()
  }

  private fun distance(km: Double): String {
    return Math.round(Math.max(0.0, km)).toString() + " km"
  }

  private fun duration(minutes: Double): String {
    val m = Math.round(Math.max(0.0, minutes))
    return if (m >= 60) (m / 60).toString() + " h " + (m % 60) + " min" else "$m min"
  }

  /** The picture; drawn again only when what it shows has changed. */
  private fun dash(
    range: Long, battery: Long, usable: Double, consumption: Double, per10: Long, reserve: Int,
    speedBand: Int, charging: Boolean, arrivalPct: Double?, arrivalStatus: String, size: IntArray
  ): CarIcon? {
    val k = range.toString() + "|" + battery + "|" + RingImage.ringColor(usable) + "|" +
      String.format(Locale.US, "%.1f", consumption) + "|" + per10 + "|" + reserve + "|" + speedBand + "|" + charging +
      "|" + (if (arrivalPct != null) Math.round(arrivalPct).toString() + arrivalStatus else "-") +
      "|" + size[0] + "|" + size[1]
    if (k == imageKey && image != null) return image
    return try {
      val bmp = DashImage.draw(range, battery, usable, consumption, per10, reserve, speedBand, charging, arrivalPct, arrivalStatus, size[0], size[1])
      val icon = CarIcon.Builder(IconCompat.createWithBitmap(bmp)).build()
      image = icon
      imageKey = k
      icon
    } catch (e: Exception) {
      null
    }
  }

  companion object {
    private const val CHECK_MS = 5_000L
  }
}
