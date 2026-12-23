import Foundation
import Capacitor
import UIKit

/// Capacitor bridge for Eloquent Edith on iOS.
/// Apple does not allow floating overlays over other apps, so Orb methods return
/// safe no-op values and the in-app Orb + keyboard extension do the work.
/// Settings only (Orb enabled, size, edge, opacity); never draft text.
@objc(EdithOrbPlugin)
public class EdithOrbPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "EdithOrbPlugin"
    public let jsName = "EdithOrb"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getOverlayPermissionStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestOverlayPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getAccessibilityStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAccessibilitySettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getOrbConfig", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateOrbConfig", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startOrbService", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopOrbService", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPendingSharedText", returnType: CAPPluginReturnPromise)
    ]

    private let configKey = "edith_orb_config_json"

    override public func load() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleShareArrived),
            name: Notification.Name("EdithShareArrived"),
            object: nil
        )
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc private func handleShareArrived() {
        // take() wipes the App Group buffer immediately after read.
        let payload = EdithEphemeralBuffer.take()
        if !payload.text.isEmpty {
            notifyListeners("sharedText", data: ["text": payload.text])
        }
    }

    @objc func getOverlayPermissionStatus(_ call: CAPPluginCall) {
        call.resolve(["granted": true])
    }

    @objc func requestOverlayPermission(_ call: CAPPluginCall) {
        call.resolve(["granted": true])
    }

    @objc func getAccessibilityStatus(_ call: CAPPluginCall) {
        call.resolve(["enabled": false, "connected": false])
    }

    @objc func openAccessibilitySettings(_ call: CAPPluginCall) {
        openSettings()
        call.resolve()
    }

    @objc func openAppSettings(_ call: CAPPluginCall) {
        openSettings()
        call.resolve()
    }

    private func openSettings() {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
        }
    }

    @objc func getOrbConfig(_ call: CAPPluginCall) {
        if let raw = UserDefaults.standard.string(forKey: configKey),
           let data = raw.data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            call.resolve(json)
            return
        }
        call.resolve([
            "enabled": false,
            "inAppOrb": false,
            "sizeDp": 48,
            "opacity": 0.9,
            "snapEdge": "free",
            "liveAssist": false,
            "grammarLevel": "minimal",
            "grammarTemperature": 0.0,
            "grammarMaxTokens": 512
        ])
    }

    private func persistConfig(_ call: CAPPluginCall) {
        guard let config = call.getObject("config") else { return }
        // Capacitor's JSObject is [String: JSValue]; bridge to [String: Any] for JSONSerialization.
        var dict = [String: Any]()
        for (key, value) in config {
            dict[key] = value
        }
        if JSONSerialization.isValidJSONObject(dict),
           let data = try? JSONSerialization.data(withJSONObject: dict),
           let raw = String(data: data, encoding: .utf8) {
            UserDefaults.standard.set(raw, forKey: configKey)
        }
    }

    @objc func updateOrbConfig(_ call: CAPPluginCall) {
        persistConfig(call)
        call.resolve(["running": false])
    }

    @objc func startOrbService(_ call: CAPPluginCall) {
        persistConfig(call)
        // No floating overlay on iOS: the in-app Orb renders inside the web view.
        call.resolve(["running": false, "reason": "ios_in_app_orb"])
    }

    @objc func stopOrbService(_ call: CAPPluginCall) {
        call.resolve(["running": false])
    }

    @objc func getPendingSharedText(_ call: CAPPluginCall) {
        let payload = EdithEphemeralBuffer.take()
        call.resolve(["text": payload.text])
    }
}
