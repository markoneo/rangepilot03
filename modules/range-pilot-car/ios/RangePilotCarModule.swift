import ExpoModulesCore

/**
 The bridge between the app (JavaScript) and the CarPlay screen. The app hands
 over the latest battery, range and consumption as JSON, the same state the
 Android Auto screen gets; what the driver taps on the car screen is picked up
 by the app with the take… functions.
 */
public class RangePilotCarModule: Module {
  public func definition() -> ModuleDefinition {
    Name("RangePilotCar")

    // a tap on the car screen: the app comes and takes what was chosen
    Events("onAction")

    OnCreate {
      // keeps the scene delegates in the binary: iOS finds them by name from Info.plist
      _ = RPPhoneSceneDelegate.self
      _ = RPCarSceneDelegate.self
      CarStore.shared.onAction = { [weak self] in
        self?.sendEvent("onAction", [:])
      }
    }

    Function("setState") { (json: String) in
      CarStore.shared.setState(json)
    }

    // reserve % chosen on the car screen since the last call, or -1
    Function("takeReserve") { () -> Int in
      return CarStore.shared.takeReserve()
    }

    // destination picked on the car screen since the last call as JSON, or ""
    Function("takeDestination") { () -> String in
      return CarStore.shared.takeDestination()
    }

    // "End drive" was confirmed on the car screen since the last call
    Function("takeEndDrive") { () -> Bool in
      return CarStore.shared.takeEndDrive()
    }
  }
}
