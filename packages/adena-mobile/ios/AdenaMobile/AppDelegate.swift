import FirebaseCore
import RNFBAppCheck
import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Push stays unavailable on builds without a Firebase config (configure() would abort).
    if Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil {
      // Installs the App Check provider factory, which Firebase reads during configure().
      RNFBAppCheckModule.sharedInstance()
      FirebaseApp.configure()
    }
    return true
  }
}
