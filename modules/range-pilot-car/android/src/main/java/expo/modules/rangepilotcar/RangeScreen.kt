package expo.modules.rangepilotcar

import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.Spanned
import androidx.car.app.CarContext
import androidx.car.app.CarToast
import androidx.car.app.Screen
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarColor
import androidx.car.app.model.CarIcon
import androidx.car.app.model.ForegroundCarColorSpan
import androidx.car.app.model.Pane
import androidx.car.app.model.PaneTemplate
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import androidx.core.graphics.drawable.IconCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import java.util.Locale

/**
 * The main car screen: range, battery on arrival and consumption as the car's
 * own text rows, the battery ring as a picture beside them (DashImage), the
 * Diagnostics button and the OBD switch in the corner, the reserve choice and
 * "Can I make it?".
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
      String.format(Locale.US, "%.1f", s.consumption) + "|" + Math.round(s.per10Km) + "|" + Math.round(s.drivenKm) + "|" + s.consTitle + "|" + s.consText + "|" + s.battTemp + "|" + s.battTone + "|" + s.alert + "|" + Math.round(s.usable) + "|" + s.driving +
      "|" + s.reserve + "|" + s.obd + "|" + CarStore.pendingReserve(carContext) +
      "|" + (s.dest?.place?.name ?: "") + "|" + Math.round(s.dest?.arrivalPct ?: 0.0) + "|" + (s.dest?.status ?: "") +
      "|" + Math.round(s.dest?.remainingKm ?: 0.0) +
      "|" + CarStore.pendingDestination(carContext).length +
      "|" + s.speedBand + "|" + s.charging + "|" + obdShown(s)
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
      // the phone's own figure, so both screens say the same; worked out here only for an older app state
      val per10 = Math.round(
        if (state.per10Km > 0) state.per10Km
        else if (state.consumption > 0) state.capacityKwh * 0.1 / state.consumption * 100.0 else 0.0
      )
      val pending = CarStore.pendingReserve(carContext)
      val reserve = if (pending >= 0) pending else state.reserve
      val to = state.dest
      val showTo = to != null && !CarStore.pendingDestination(carContext).contains("\"clear\"")

      // The battery is falling much faster than the range allows for: first line, in red, and said once
      if (state.alert.isNotEmpty()) {
        val text = state.alert + " · slow down, find a charger"
        val line = SpannableString(text)
        line.setSpan(ForegroundCarColorSpan.create(CarColor.RED), 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        pane.addRow(Row.Builder().setTitle("Battery dropping fast").addText(line).build())
        if (toastedAlert != state.alert) {
          toastedAlert = state.alert
          CarToast.makeText(carContext, "Battery dropping fast: " + state.alert, CarToast.LENGTH_LONG).show()
        }
      } else {
        toastedAlert = ""
      }
      // The numbers are the car's own text rows; the picture beside them is the battery ring.
      val toText = if (reserve > 0) "to $reserve% reserve" else "to 0%"
      // The range is the big number in the picture; the battery % is the first row.
      pane.addRow(
        row(
          "Battery $battery%",
          (if (state.charging) "charging" else if (!state.obd && state.driving) "estimated" else if (state.obd) "live from the car" else "set on the phone") +
            " · range " + toText
        )
      )
      if (to != null && showTo) {
        // Battery on arrival, minus when it will not reach. No km or time: the navigation shows those.
        val pct = Math.round(to.arrivalPct)
        val note = if (pct <= 0) "charge on the way" else if (to.status == "ok") "enough battery" else "tight"
        val where = to.place.name + " · " + note
        val color = if (pct <= 0) CarColor.RED else if (to.status == "ok") CarColor.GREEN else CarColor.YELLOW
        val line = SpannableString(where)
        line.setSpan(ForegroundCarColorSpan.create(color), 0, where.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        val title = "Arrival " + (if (pct < 0) "\u2212" + (-pct) else pct.toString()) + "%"
        pane.addRow(Row.Builder().setTitle(title).addText(line).build())
      }
      // cars that count their own energy: consumption now, with the drive's average under it
      pane.addRow(
        if (state.consTitle.isNotEmpty()) row(state.consTitle, state.consText)
        else row(String.format(Locale.US, "%.1f kWh/100 km", state.consumption), "$per10 km per 10% of battery")
      )
      // km of this drive, large enough to read; the car allows four rows, so it gives way to a warning
      val rows = 2 + (if (state.alert.isNotEmpty()) 1 else 0) + (if (to != null && showTo) 1 else 0)
      if (state.driving && state.drivenKm >= 0.5 && rows < 4) {
        pane.addRow(row(Math.round(state.drivenKm).toString() + " km driven", "this drive · " + duration(state.drivenMin)))
      }
      if (carContext.carAppApiLevel >= 4) {
        val icon = dash(range, reserve, battery, state.usable, state.speedBand, state.charging, state.battTemp, state.battTone)
        if (icon != null) pane.setImage(icon)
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
  private var toastedAlert = ""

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
  private fun dash(range: Long, reserve: Int, battery: Long, usable: Double, speedBand: Int, charging: Boolean, battTemp: String, battTone: String): CarIcon? {
    val k = range.toString() + "|" + reserve + "|" + battery + "|" + RingImage.ringColor(usable) + "|" + charging + "|" + battTemp + "|" + battTone
    if (k == imageKey && image != null) return image
    return try {
      val icon = CarIcon.Builder(IconCompat.createWithBitmap(DashImage.draw(range, reserve, battery, usable, speedBand, charging, battTemp, battTone))).build()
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
