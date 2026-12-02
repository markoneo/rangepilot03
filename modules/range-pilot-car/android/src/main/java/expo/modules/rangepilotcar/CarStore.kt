package expo.modules.rangepilotcar

import android.content.Context
import org.json.JSONObject

/** The destination of the running drive, as the phone app sees it right now. */
class DestInfo(
  val place: CarPlace,
  val remainingKm: Double,
  val minutes: Double,
  val arrivalPct: Double,
  /** "ok" | "tight" | "no" */
  val status: String
)

/** One line of the Diagnostics screen, written by the phone app. */
class DiagRow(
  val title: String,
  val text: String,
  /** "ok" | "warn" | "bad" | "" */
  val tone: String
)

/** What the phone app last told us about the car. */
class CarState(
  val battery: Double,
  /** battery above the reserve (ring colour) */
  val usable: Double,
  val rangeKm: Double,
  val consumption: Double,
  val capacityKwh: Double,
  val driving: Boolean,
  /** reserve in % (0 = off) */
  val reserve: Int,
  /** battery % is read live from the car (OBD) */
  val obd: Boolean,
  val lat: Double?,
  val lon: Double?,
  val fixTs: Long,
  val ts: Long,
  val ocmKey: String,
  /** consumption the "Can I make it?" estimate plans with (level-road figure with OBD) */
  val planConsumption: Double,
  val googleKey: String,
  /** destinations used before, newest first */
  val recents: List<CarPlace>,
  val dest: DestInfo?,
  /** speed band for the picture's background, 0..3 (see DashImage.speedBand) */
  val speedBand: Int,
  /** the car is charging (seen over OBD) */
  val charging: Boolean,
  /** "off" | "connecting" | "connected" | "lost" | "unsupported-car" */
  val obdStatus: String,
  /** an adapter has been connected before, so it can be switched on from the car */
  val obdSetUp: Boolean,
  /** side of the car picture in dp as chosen in Settings; 0 = fitted to the car screen */
  val picSize: Int,
  /** the last check of the car, as lines for the Diagnostics screen (empty: no check yet) */
  val diagRows: List<DiagRow>,
  /** when that check ran (ms), 0 without one */
  val diagAt: Long,
  /** why a check asked for on the car screen did not run, or "" */
  val diagNote: String
)

object CarStore {
  private const val PREFS = "rangepilot_car"
  private const val KEY = "state"
  private const val KEY_RESERVE = "pending_reserve"
  private const val KEY_DEST = "pending_destination"
  private const val KEY_OBD = "pending_obd"
  private const val OBD_WAIT_MS = 60_000L
  private const val KEY_DISPLAY = "car_display"
  private const val KEY_DIAG = "pending_diag"
  private const val KEY_DIAG_TAKEN = "pending_diag_taken"
  private const val DIAG_WAIT_MS = 120_000L

  /** The car screen as last seen ("1707 x 960 dp, 160 dpi, picture 730 dp"), for the Settings screen. */
  fun carDisplay(context: Context): String {
    return context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString(KEY_DISPLAY, "") ?: ""
  }

  fun setCarDisplay(context: Context, value: String) {
    val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (prefs.getString(KEY_DISPLAY, "") != value) prefs.edit().putString(KEY_DISPLAY, value).apply()
  }

  fun write(context: Context, json: String) {
    context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY, json)
      .apply()
  }

  /** Reserve chosen on the car screen that the app has not picked up yet; -1 = none. */
  fun pendingReserve(context: Context): Int {
    return context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getInt(KEY_RESERVE, -1)
  }

  fun setPendingReserve(context: Context, value: Int) {
    context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putInt(KEY_RESERVE, value)
      .apply()
  }

  /** Returns the reserve chosen on the car screen and clears it; -1 = none. */
  fun takePendingReserve(context: Context): Int {
    val v = pendingReserve(context)
    if (v >= 0) setPendingReserve(context, -1)
    return v
  }

  fun read(context: Context): CarState? {
    return try {
      val raw = context.applicationContext
        .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .getString(KEY, null) ?: return null
      val o = JSONObject(raw)
      val battery = o.optDouble("battery", Double.NaN)
      val consumption = o.optDouble("consumption", Double.NaN)
      val capacity = o.optDouble("capacityKwh", Double.NaN)
      if (battery.isNaN() || consumption.isNaN() || capacity.isNaN()) return null
      val lat = o.optDouble("lat", Double.NaN)
      val lon = o.optDouble("lon", Double.NaN)
      val hasPos = !lat.isNaN() && !lon.isNaN()
      val recents = ArrayList<CarPlace>()
      val list = o.optJSONArray("recents")
      if (list != null) {
        for (i in 0 until list.length()) {
          val place = place(list.optJSONObject(i))
          if (place != null) recents.add(place)
        }
      }
      val diagRows = ArrayList<DiagRow>()
      val diag = o.optJSONObject("diag")
      val rows = diag?.optJSONArray("rows")
      if (rows != null) {
        for (i in 0 until rows.length()) {
          val r = rows.optJSONObject(i) ?: continue
          val title = r.optString("title", "").trim()
          val text = r.optString("text", "").trim()
          if (title.isNotEmpty() && text.isNotEmpty()) diagRows.add(DiagRow(title, text, r.optString("tone", "")))
        }
      }
      val d = o.optJSONObject("dest")
      val destPlace = place(d)
      val dest = if (d != null && destPlace != null) {
        DestInfo(
          destPlace,
          d.optDouble("remainingKm", 0.0),
          d.optDouble("minutes", 0.0),
          d.optDouble("arrivalPct", 0.0),
          d.optString("status", "ok")
        )
      } else {
        null
      }
      CarState(
        battery = battery,
        usable = o.optDouble("usable", battery),
        rangeKm = o.optDouble("rangeKm", 0.0),
        consumption = consumption,
        capacityKwh = capacity,
        driving = o.optBoolean("driving", false),
        reserve = o.optInt("reserve", 0),
        obd = o.optBoolean("obd", false),
        lat = if (hasPos) lat else null,
        lon = if (hasPos) lon else null,
        fixTs = o.optLong("fixTs", 0L),
        ts = o.optLong("ts", 0L),
        ocmKey = o.optString("ocmKey", ""),
        planConsumption = o.optDouble("planConsumption", consumption),
        googleKey = o.optString("googleKey", ""),
        recents = recents,
        dest = dest,
        speedBand = Math.max(0, Math.min(3, o.optInt("speedBand", 0))),
        charging = o.optBoolean("charging", false),
        obdStatus = o.optString("obdStatus", if (o.optBoolean("obd", false)) "connected" else "off"),
        obdSetUp = o.optBoolean("obdSetUp", false),
        picSize = Math.max(0, Math.min(1600, o.optInt("picSize", 0))),
        diagRows = diagRows,
        diagAt = diag?.optLong("at", 0L) ?: 0L,
        diagNote = diag?.optString("note", "") ?: ""
      )
    } catch (e: Exception) {
      null
    }
  }

  private fun place(o: JSONObject?): CarPlace? {
    if (o == null) return null
    val lat = o.optDouble("lat", Double.NaN)
    val lon = o.optDouble("lon", Double.NaN)
    val name = if (o.isNull("name")) "" else o.optString("name", "").trim()
    if (lat.isNaN() || lon.isNaN() || name.isEmpty()) return null
    return CarPlace(name, if (o.isNull("address")) "" else o.optString("address", "").trim(), lat, lon)
  }

  // ---- destination picked or cleared on the car screen, for the app to pick up ----

  fun pendingDestination(context: Context): String {
    return context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString(KEY_DEST, "") ?: ""
  }

  fun setPendingDestination(context: Context, json: String) {
    context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_DEST, json)
      .apply()
  }

  fun takePendingDestination(context: Context): String {
    val v = pendingDestination(context)
    if (v.isNotEmpty()) setPendingDestination(context, "")
    return v
  }

  // ---- OBD switched on or off on the car screen, for the app to pick up ----

  /** "on", "off" or "" (nothing waiting). A tap the app did not pick up within a minute is dropped. */
  fun pendingObd(context: Context): String {
    val raw = context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString(KEY_OBD, "") ?: ""
    val cut = raw.indexOf('|')
    if (cut <= 0) return ""
    val at = raw.substring(cut + 1).toLongOrNull() ?: return ""
    if (Math.abs(System.currentTimeMillis() - at) > OBD_WAIT_MS) return ""
    return raw.substring(0, cut)
  }

  fun setPendingObd(context: Context, value: String) {
    context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_OBD, if (value.isEmpty()) "" else value + "|" + System.currentTimeMillis())
      .apply()
  }

  // ---- "Check now" tapped on the Diagnostics screen, for the app to pick up ----

  /** A check was asked for on the car screen and the app has not answered yet (dropped after two minutes). */
  fun pendingDiag(context: Context): Boolean {
    val at = context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getLong(KEY_DIAG, 0L)
    return at > 0L && Math.abs(System.currentTimeMillis() - at) < DIAG_WAIT_MS
  }

  fun setPendingDiag(context: Context, on: Boolean) {
    context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putLong(KEY_DIAG, if (on) System.currentTimeMillis() else 0L)
      .apply()
  }

  /** True once per tap: the app runs the check (or says why not) and calls [setPendingDiag] false when done. */
  fun takeDiagRequest(context: Context): Boolean {
    val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val at = prefs.getLong(KEY_DIAG, 0L)
    if (at <= 0L || prefs.getLong(KEY_DIAG_TAKEN, 0L) == at) return false
    prefs.edit().putLong(KEY_DIAG_TAKEN, at).apply()
    return Math.abs(System.currentTimeMillis() - at) < DIAG_WAIT_MS
  }

  fun takePendingObd(context: Context): String {
    val v = pendingObd(context)
    if (v.isNotEmpty()) setPendingObd(context, "")
    return v
  }
}
