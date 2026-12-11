package expo.modules.rangepilotcar

import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The app hands its latest battery, range and position to the car screen and
 * to the floating bubble here. The car screen (RangePilotCarService) can run
 * while the app's JS is not running, so the state is kept in SharedPreferences.
 */
class RangePilotCarModule : Module() {
  /**
   * A clock for the app's JS. With the app in the background Android stops the
   * timers of the JS side, so nothing there happens "every 10 seconds" any
   * more; a native timer keeps running. Every tick is sent to the app, which
   * uses it to read the battery from the car and to refresh the car screen.
   */
  private val main = Handler(Looper.getMainLooper())
  private val clock = object : Runnable {
    override fun run() {
      try {
        sendEvent("onTick", mapOf("at" to System.currentTimeMillis().toDouble()))
      } catch (e: Exception) {
        // the app's JS is not running: nobody to tell
      }
      main.postDelayed(this, TICK_MS)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("RangePilotCar")

    Events("onTick")

    OnCreate {
      main.removeCallbacks(clock)
      main.postDelayed(clock, TICK_MS)
    }

    OnDestroy {
      main.removeCallbacks(clock)
    }

    Function("setState") { json: String ->
      val context = appContext.reactContext
      if (context != null) {
        CarStore.write(context, json)
        Bubble.refresh()
      }
    }

    // ---- floating range bubble over other apps ----

    Function("bubbleAllowed") {
      val context = appContext.reactContext
      if (context != null) Bubble.allowed(context) else false
    }

    Function("openBubblePermission") {
      val context = appContext.reactContext
      if (context != null) Bubble.openPermission(context)
    }

    Function("showBubble") {
      val context = appContext.reactContext
      if (context != null) Bubble.show(context)
    }

    Function("hideBubble") {
      val context = appContext.reactContext
      if (context != null) Bubble.hide(context)
    }

    // Reserve picked on the car screen since the last call, or -1.
    Function("takeReserve") {
      val context = appContext.reactContext
      if (context != null) CarStore.takePendingReserve(context) else -1
    }

    // Destination picked (JSON) or cleared ({"clear":true}) on the car screen since the last call, or "".
    Function("takeDestination") {
      val context = appContext.reactContext
      if (context != null) CarStore.takePendingDestination(context) else ""
    }

    // The alarm tone of the "battery dropping fast" warning: three long beeps at full
    // volume on the media channel, which is the one a connected car plays.
    Function("alarm") {
      Thread {
        var tone: ToneGenerator? = null
        try {
          tone = ToneGenerator(AudioManager.STREAM_MUSIC, 100)
          for (i in 0 until 3) {
            tone.startTone(ToneGenerator.TONE_CDMA_EMERGENCY_RINGBACK, 900)
            Thread.sleep(1200)
          }
        } catch (e: Exception) {
          // no sound on this phone right now: the screen and the vibration still warn
        } finally {
          try {
            tone?.release()
          } catch (e: Exception) {
          }
        }
      }.start()
    }

    // "Check now" was tapped on the car's Diagnostics screen since the last call.
    Function("takeDiag") {
      val context = appContext.reactContext
      if (context != null) CarStore.takeDiagRequest(context) else false
    }

    // The check asked for on the car screen is over (done, or not possible right now).
    Function("diagDone") {
      val context = appContext.reactContext
      if (context != null) CarStore.setPendingDiag(context, false)
    }

    // OBD switched "on" or "off" on the car screen since the last call, or "".
    Function("takeObd") {
      val context = appContext.reactContext
      if (context != null) CarStore.takePendingObd(context) else ""
    }
  }

  companion object {
    private const val TICK_MS = 5_000L
  }
}
