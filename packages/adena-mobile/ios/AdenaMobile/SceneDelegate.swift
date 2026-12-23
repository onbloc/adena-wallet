import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import UIKit
import UserNotifications

class SceneDelegate: RCTDefaultReactNativeFactoryDelegate, UIWindowSceneDelegate {
  var window: UIWindow?
  var reactNativeFactory: RCTReactNativeFactory?
  // Hides wallet content in the app switcher snapshot and while the screen is captured.
  private var privacyCover: UIView?
  // React Native changes the status bar style without a notification (e.g. the splash mounting under the cover).
  private var privacyCoverSync: Timer?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else {
      return
    }

    // A cold start from a notification tap only reports it here; JS reads it through AdenaLaunchNotification.
    AdenaLaunchNotificationStore.capture(connectionOptions.notificationResponse)
    dependencyProvider = RCTAppDependencyProvider()
    reactNativeFactory = RCTReactNativeFactory(delegate: self)
    window = UIWindow(windowScene: windowScene)
    
    #if DEBUG
    let devMenuConfiguration = RCTDevMenuConfiguration(
      devMenuEnabled: true,
      shakeGestureEnabled: true,
      keyboardShortcutsEnabled: true
    )
    reactNativeFactory?.devMenuConfiguration = devMenuConfiguration
    #endif
    
    reactNativeFactory?.startReactNative(
      withModuleName: "Adena",
      in: window,
      connectionOptions: connectionOptions
    )

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(screenCaptureChanged),
      name: UIScreen.capturedDidChangeNotification,
      object: nil
    )
    // The change notification does not fire for a capture that was already running at launch.
    if windowScene.screen.isCaptured {
      showPrivacyCover()
    }
  }

  // A discarded scene never becomes active again, so stop the cover's sync timer here.
  func sceneDidDisconnect(_ scene: UIScene) {
    hidePrivacyCover()
  }

  func sceneWillResignActive(_ scene: UIScene) {
    showPrivacyCover()
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    if window?.windowScene?.screen.isCaptured == true {
      showPrivacyCover()
    } else {
      hidePrivacyCover()
    }
  }

  @objc private func screenCaptureChanged() {
    if window?.windowScene?.screen.isCaptured == true {
      showPrivacyCover()
    } else if window?.windowScene?.activationState == .foregroundActive {
      hidePrivacyCover()
    }
  }

  private func showPrivacyCover() {
    guard let window, privacyCover == nil else {
      return
    }
    // Its own assets, apart from the launch screen (which follows the system appearance), so it can follow the status bar (see syncPrivacyCover).
    let cover = UIView(frame: window.bounds)
    cover.backgroundColor = UIColor(named: "PrivacyBackground") ?? .systemBackground
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    let logo = UIImageView(image: UIImage(named: "PrivacyLogo"))
    logo.contentMode = .scaleAspectFit
    logo.translatesAutoresizingMaskIntoConstraints = false
    cover.addSubview(logo)
    NSLayoutConstraint.activate([
      logo.widthAnchor.constraint(equalToConstant: 400),
      logo.heightAnchor.constraint(equalToConstant: 400),
      logo.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
      logo.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
    ])
    window.addSubview(cover)
    privacyCover = cover
    syncPrivacyCover()
    privacyCoverSync = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
      self?.syncPrivacyCover()
    }
  }

  private func hidePrivacyCover() {
    privacyCoverSync?.invalidate()
    privacyCoverSync = nil
    privacyCover?.removeFromSuperview()
    privacyCover = nil
  }

  // Dark cover under light status bar content, light cover under dark content, whatever React set:
  // the cover does not own the status bar, so it matches it instead.
  private func syncPrivacyCover() {
    guard let cover = privacyCover, let window else {
      return
    }
    let lightContent: Bool
    switch window.windowScene?.statusBarManager?.statusBarStyle {
    case .lightContent:
      lightContent = true
    case .darkContent:
      lightContent = false
    default:
      lightContent = window.traitCollection.userInterfaceStyle == .dark
    }
    let style: UIUserInterfaceStyle = lightContent ? .dark : .light
    if cover.overrideUserInterfaceStyle != style {
      cover.overrideUserInterfaceStyle = style
    }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    RCTLinkingManager.scene(scene, openURLContexts: URLContexts)
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    RCTLinkingManager.scene(scene, continue: userActivity)
  }

  override func bundleURL() -> URL? {
    #if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
    #else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}

// The notification tap that launched the scene, kept until JS takes it.
@objc(AdenaLaunchNotificationStore)
public final class AdenaLaunchNotificationStore: NSObject {
  private static let lock = NSLock()
  private static var payload: String?

  static func capture(_ response: UNNotificationResponse?) {
    guard let content = response?.notification.request.content else {
      return
    }
    var data: [String: String] = [:]
    for case let (key as String, value as String) in content.userInfo {
      data[key] = value
    }
    var message: [String: Any] = ["data": data]
    message["messageId"] = content.userInfo["gcm.message_id"] as? String
    message["title"] = content.title.isEmpty ? nil : content.title
    message["body"] = content.body.isEmpty ? nil : content.body
    guard let json = try? JSONSerialization.data(withJSONObject: message) else {
      return
    }
    lock.lock()
    payload = String(data: json, encoding: .utf8)
    lock.unlock()
  }

  @objc public static func take() -> String {
    lock.lock()
    defer { lock.unlock() }
    let taken = payload ?? ""
    payload = nil
    return taken
  }
}
