import CarPlay
import UIKit

/**
 CarPlay needs the app to use scenes: one for the phone screen, one for the car.
 The names of these two classes are in Info.plist (plugins/withCarPlay.js).
 */

/// The car screen.
@objc(RPCarSceneDelegate)
public class RPCarSceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
  public func templateApplicationScene(
    _ templateApplicationScene: CPTemplateApplicationScene,
    didConnect interfaceController: CPInterfaceController
  ) {
    CarStore.shared.connect(interfaceController)
  }

  public func templateApplicationScene(
    _ templateApplicationScene: CPTemplateApplicationScene,
    didDisconnectInterfaceController interfaceController: CPInterfaceController
  ) {
    CarStore.shared.disconnect()
  }
}

/**
 The phone screen. The app delegate still creates the window and starts the app
 in it, as before; here that window is only put on the phone's scene. Links and
 the become-active / go-to-background calls, which iOS now sends to the scene,
 are passed on to the app delegate so the rest of the app sees no difference.
 */
@objc(RPPhoneSceneDelegate)
public class RPPhoneSceneDelegate: UIResponder, UIWindowSceneDelegate {
  public var window: UIWindow?

  private static func appWindow() -> UIWindow? {
    guard let delegate = UIApplication.shared.delegate else { return nil }
    if let w = delegate.window ?? nil { return w }
    // the window is a plain Swift property of the app delegate on some setups
    var mirror: Mirror? = Mirror(reflecting: delegate)
    while let m = mirror {
      for child in m.children where child.label == "window" {
        if let w = child.value as? UIWindow { return w }
      }
      mirror = m.superclassMirror
    }
    return nil
  }

  public func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene else { return }
    guard let appWindow = RPPhoneSceneDelegate.appWindow() else { return }
    appWindow.windowScene = windowScene
    appWindow.frame = windowScene.coordinateSpace.bounds
    appWindow.makeKeyAndVisible()
    window = appWindow
    // opened by a link (the Live Activity, rangepilot://…): hand it over once the app is up
    let urls = connectionOptions.urlContexts.map { $0.url }
    if !urls.isEmpty {
      DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
        urls.forEach { RPPhoneSceneDelegate.open($0) }
      }
    }
  }

  private static func open(_ url: URL) {
    let app = UIApplication.shared
    _ = app.delegate?.application?(app, open: url, options: [:])
  }

  public func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    URLContexts.forEach { RPPhoneSceneDelegate.open($0.url) }
  }

  public func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    let app = UIApplication.shared
    _ = app.delegate?.application?(app, continue: userActivity, restorationHandler: { _ in })
  }

  public func sceneDidBecomeActive(_ scene: UIScene) {
    UIApplication.shared.delegate?.applicationDidBecomeActive?(UIApplication.shared)
  }

  public func sceneWillResignActive(_ scene: UIScene) {
    UIApplication.shared.delegate?.applicationWillResignActive?(UIApplication.shared)
  }

  public func sceneDidEnterBackground(_ scene: UIScene) {
    UIApplication.shared.delegate?.applicationDidEnterBackground?(UIApplication.shared)
  }

  public func sceneWillEnterForeground(_ scene: UIScene) {
    UIApplication.shared.delegate?.applicationWillEnterForeground?(UIApplication.shared)
  }
}
