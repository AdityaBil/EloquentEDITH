import Foundation

/// Ephemeral App Group handoff for "Open in App" from the Share Extension.
/// The buffer is wiped immediately when the app reads it and expires after 120 s.
/// It is never used as a draft store.
public enum EdithEphemeralBuffer {
    private static let key = "edith_pending_share_v1"
    private static let maxAge: TimeInterval = 120

    public static func store(text: String, mode: String = "enhance") {
        guard let defaults = UserDefaults(suiteName: EdithConfig.appGroup) else { return }
        defaults.set([
            "text": String(text.prefix(6000)),
            "mode": mode,
            "at": Date().timeIntervalSince1970
        ], forKey: key)
        defaults.synchronize()
    }

    public static func peek() -> String {
        guard let defaults = UserDefaults(suiteName: EdithConfig.appGroup),
              let payload = defaults.dictionary(forKey: key),
              let at = payload["at"] as? TimeInterval,
              Date().timeIntervalSince1970 - at < maxAge else {
            return ""
        }
        return (payload["text"] as? String) ?? ""
    }

    /// Reads and immediately wipes the buffer.
    public static func take() -> (text: String, mode: String) {
        guard let defaults = UserDefaults(suiteName: EdithConfig.appGroup) else { return ("", "enhance") }
        defer {
            defaults.removeObject(forKey: key)
            defaults.synchronize()
        }
        guard let payload = defaults.dictionary(forKey: key),
              let at = payload["at"] as? TimeInterval,
              Date().timeIntervalSince1970 - at < maxAge else {
            return ("", "enhance")
        }
        return ((payload["text"] as? String) ?? "", (payload["mode"] as? String) ?? "enhance")
    }

    public static func wipe() {
        guard let defaults = UserDefaults(suiteName: EdithConfig.appGroup) else { return }
        defaults.removeObject(forKey: key)
        defaults.synchronize()
    }
}
