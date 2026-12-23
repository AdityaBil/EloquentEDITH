import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        // EdithBridgeViewController registers the local EdithOrb Capacitor plugin.
        window?.rootViewController = EdithBridgeViewController()
        window?.makeKeyAndVisible()

        if connectionOptions.urlContexts.contains(where: { $0.url.scheme == EdithConfig.urlScheme }) {
            notifyShareArrived()
        }

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        if URLContexts.contains(where: { $0.url.scheme == EdithConfig.urlScheme }) {
            notifyShareArrived()
        }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        SceneDelegateProxy.shared.sceneDidDisconnect(scene)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        // Native launch / resume: put TLS connections in the keep-alive pool.
        EdithAPIClient.shared.warmup()
        if !EdithEphemeralBuffer.peek().isEmpty {
            notifyShareArrived()
        }
        SceneDelegateProxy.shared.sceneDidBecomeActive(scene)
    }

    func sceneWillResignActive(_ scene: UIScene) {
        // Screen lock or app switch: wipe every ephemeral buffer and in-flight request.
        EdithAPIClient.shared.cancelActive()
        EdithAPIClient.shared.wipe()
        EdithEphemeralBuffer.wipe()
        SceneDelegateProxy.shared.sceneWillResignActive(scene)
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        SceneDelegateProxy.shared.sceneWillEnterForeground(scene)
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        SceneDelegateProxy.shared.sceneDidEnterBackground(scene)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    private func notifyShareArrived() {
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: Notification.Name("EdithShareArrived"), object: nil)
        }
    }
}
