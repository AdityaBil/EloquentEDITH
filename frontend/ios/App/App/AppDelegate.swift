import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        if #available(iOS 16.0, *) {
            EdithShortcuts.updateAppShortcutParameters()
        }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Zero draft persistence: wipe memory caches and ephemeral handoff buffers.
        EdithAPIClient.shared.cancelActive()
        EdithAPIClient.shared.wipe()
        EdithEphemeralBuffer.wipe()
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        EdithAPIClient.shared.warmup()
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Native launch / resume: warm TLS keep-alive pool for both API clients.
        EdithAPIClient.shared.warmup()
    }

    func applicationWillTerminate(_ application: UIApplication) {
        EdithAPIClient.shared.cancelActive()
        EdithAPIClient.shared.wipe()
        EdithEphemeralBuffer.wipe()
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
