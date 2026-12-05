package expo.modules.rangepilotcar

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors

/**
 * OBD adapters with classic Bluetooth ("Bluetooth 3.0", serial port profile).
 * They cannot be reached over Bluetooth LE, which is what the rest of the app
 * uses, so this opens a plain serial connection to an adapter the driver has
 * paired in the phone's Bluetooth settings. Text in, text out: what is sent to
 * the car is decided in the app (utils/obd.ts), exactly as for LE adapters.
 */
@SuppressLint("MissingPermission")
class RangePilotBtModule : Module() {
  private val lock = Any()
  private var socket: BluetoothSocket? = null
  private var session = 0
  private val writer = Executors.newSingleThreadExecutor()

  private fun adapter(): BluetoothAdapter? {
    val context = appContext.reactContext ?: return null
    return (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
  }

  private fun emit(name: String, body: Map<String, Any?>) {
    try {
      sendEvent(name, body)
    } catch (e: Exception) {
      // the app's screen is gone: nobody to tell
    }
  }

  private fun closeSocket() {
    val s = synchronized(lock) {
      session++
      val old = socket
      socket = null
      old
    }
    try {
      s?.close()
    } catch (e: Exception) {
    }
  }

  override fun definition() = ModuleDefinition {
    Name("RangePilotBt")

    Events("onOpen", "onData", "onClosed")

    // Devices paired with the phone, as JSON: [{id, name, serial}]. "serial" marks the
    // kind of device OBD adapters report themselves as (no audio, phone, watch…).
    Function("paired") {
      val out = JSONArray()
      try {
        val bonded = adapter()?.bondedDevices
        if (bonded != null) {
          for (d in bonded) {
            val major = d.bluetoothClass?.majorDeviceClass ?: -1
            out.put(
              JSONObject()
                .put("id", d.address)
                .put("name", d.name ?: "")
                .put("serial", major == BluetoothClass.Device.Major.UNCATEGORIZED || major == BluetoothClass.Device.Major.MISC)
            )
          }
        }
      } catch (e: Exception) {
        // Bluetooth off or not allowed: an empty list
      }
      out.toString()
    }

    // Opens the serial connection in the background. Returns the number of this
    // attempt; "onOpen", "onData" and "onClosed" carry it.
    Function("connect") { address: String ->
      closeSocket()
      val id = synchronized(lock) { session }
      Thread {
        var s: BluetoothSocket? = null
        var error = ""
        try {
          val bt = adapter() ?: throw IllegalStateException("This phone has no Bluetooth.")
          if (!bt.isEnabled) throw IllegalStateException("Bluetooth is switched off.")
          val device = bt.getRemoteDevice(address)
          try {
            bt.cancelDiscovery()
          } catch (e: Exception) {
          }
          var open: BluetoothSocket = device.createRfcommSocketToServiceRecord(SPP)
          s = open
          try {
            open.connect()
          } catch (first: Exception) {
            // some adapters only accept the connection without encryption
            try {
              open.close()
            } catch (e: Exception) {
            }
            open = device.createInsecureRfcommSocketToServiceRecord(SPP)
            s = open
            open.connect()
          }
          val live = open
          val mine = synchronized(lock) {
            if (id == session) {
              socket = live
              true
            } else {
              false
            }
          }
          if (mine) {
            emit("onOpen", mapOf("session" to id, "name" to (device.name ?: "")))
            val input = live.inputStream
            val buf = ByteArray(1024)
            while (true) {
              val n = input.read(buf)
              if (n < 0) break
              if (n > 0) emit("onData", mapOf("session" to id, "text" to String(buf, 0, n, Charsets.ISO_8859_1)))
            }
          }
        } catch (e: Exception) {
          error = e.message ?: "The connection was lost."
        } finally {
          try {
            s?.close()
          } catch (e: Exception) {
          }
          synchronized(lock) {
            if (id == session) socket = null
          }
          emit("onClosed", mapOf("session" to id, "error" to error))
        }
      }.start()
      id
    }

    Function("write") { text: String ->
      val s = synchronized(lock) { socket }
      if (s != null) {
        writer.execute {
          try {
            s.outputStream.write(text.toByteArray(Charsets.ISO_8859_1))
            s.outputStream.flush()
          } catch (e: Exception) {
            // the reading side notices the lost connection and reports it
            try {
              s.close()
            } catch (e2: Exception) {
            }
          }
        }
      }
      s != null
    }

    Function("close") {
      closeSocket()
    }

    OnDestroy {
      closeSocket()
    }
  }

  companion object {
    /** The serial port profile every ELM327 adapter with classic Bluetooth offers. */
    private val SPP: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
  }
}
