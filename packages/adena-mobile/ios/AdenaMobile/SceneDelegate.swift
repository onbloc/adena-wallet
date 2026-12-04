import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import UIKit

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
    // Its own assets, unlike the always-dark launch screen, so it can follow the status bar (see syncPrivacyCover).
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
