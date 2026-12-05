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
import androidx.car.app.model.ForegroundCarColorSpan
import androidx.car.app.model.ItemList
import androidx.car.app.model.ListTemplate
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

/**
 * Diagnostics on the car screen: what the phone app found at its last check of
 * the car (12 V battery, fault codes, temperatures, control units), as a short
 * list. "Check now" asks the phone app to run the check again; the app only
 * does that with the car parked.
 */
class DiagnosticsScreen(carContext: CarContext) : Screen(carContext), DefaultLifecycleObserver {
  private val main = Handler(Looper.getMainLooper())
  private var shownKey = ""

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

  private fun key(s: CarState?): String {
    if (s == null) return "none"
    val b = StringBuilder()
    b.append(s.diagAt).append('|').append(s.diagNote).append('|').append(ago(s.diagAt))
    b.append('|').append(CarStore.pendingDiag(carContext))
    for (r in s.diagRows) b.append('|').append(r.title).append('=').append(r.text).append(r.tone)
    return b.toString()
  }

  /** "just now", "5 min ago", "3 h ago", "2 days ago". */
  private fun ago(at: Long): String {
    if (at <= 0L) return ""
    val min = Math.max(0L, (System.currentTimeMillis() - at) / 60_000L)
    return if (min < 1) "just now"
    else if (min < 60) "$min min ago"
    else if (min < 48 * 60) (min / 60).toString() + " h ago"
    else (min / (24 * 60)).toString() + " days ago"
  }

  private fun colored(text: String, tone: String): CharSequence {
    val color = when (tone) {
      "ok" -> CarColor.GREEN
      "warn" -> CarColor.YELLOW
      "bad" -> CarColor.RED
      else -> return text
    }
    val line = SpannableString(text)
    line.setSpan(ForegroundCarColorSpan.create(color), 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
    return line
  }

  override fun onGetTemplate(): Template {
    val state = CarStore.read(carContext)
    shownKey = key(state)
    val list = ItemList.Builder()
    val checking = CarStore.pendingDiag(carContext)

    if (checking) {
      list.addItem(Row.Builder().setTitle("Checking the car…").addText("This takes about half a minute.").build())
    } else if (state != null && state.diagNote.isNotEmpty()) {
      list.addItem(Row.Builder().setTitle("Not checked").addText(state.diagNote).build())
    }
    if (state == null || state.diagRows.isEmpty()) {
      if (!checking) {
        list.addItem(
          Row.Builder()
            .setTitle("No check yet")
            .addText("With the car parked, tap Check now or open Diagnostics in Range Pilot on the phone.")
            .build()
        )
      }
    } else {
      // the car shows a handful of rows, fewer while driving: the most important first
      var room = if (checking || state.diagNote.isNotEmpty()) 4 else 5
      for (r in state.diagRows) {
        if (room-- <= 0) break
        list.addItem(Row.Builder().setTitle(r.title).addText(colored(r.text, r.tone)).build())
      }
      list.addItem(Row.Builder().setTitle("Last check").addText(ago(state.diagAt)).build())
    }

    val template = ListTemplate.Builder()
      .setSingleList(list.build())
      .setTitle("Diagnostics")
      .setHeaderAction(Action.BACK)
    try {
      template.setActionStrip(
        ActionStrip.Builder().addAction(
          Action.Builder().setTitle("Check now").setOnClickListener {
            val now = CarStore.read(carContext)
            if (now == null || !now.obdSetUp) {
              CarToast.makeText(carContext, "Connect your OBD adapter in Range Pilot on the phone first", CarToast.LENGTH_LONG).show()
            } else {
              CarStore.setPendingDiag(carContext, true)
              invalidate()
            }
          }.build()
        ).build()
      )
    } catch (e: Exception) {
      // a car that does not take the button still gets the list
    }
    return template.build()
  }

  companion object {
    private const val CHECK_MS = 3_000L
  }
}
