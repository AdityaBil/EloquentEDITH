import Foundation

/// Shared, non-secret configuration. Never place LLM provider keys in the app.
public enum EdithConfig {
    public static let appGroup = "group.com.adityab.eloquentedith"
    public static let urlScheme = "eloquentedith"
    public static let fallbackAPIBase = "https://eloquentedith-api.onrender.com"

    /// Public HTTPS FastAPI base URL. Override with the EDITH_API_BASE_URL build setting,
    /// an Info.plist key, or the App Group key "edith_api_base_url" (set by the app).
    public static var apiBaseURL: String {
        if let env = ProcessInfo.processInfo.environment["EDITH_API_BASE_URL"], !env.isEmpty {
            return trim(env)
        }
        if let plist = Bundle.main.object(forInfoDictionaryKey: "EDITH_API_BASE_URL") as? String,
           !plist.isEmpty, !plist.hasPrefix("$(") {
            return trim(plist)
        }
        if let shared = UserDefaults(suiteName: appGroup),
           let saved = shared.string(forKey: "edith_api_base_url"), !saved.isEmpty {
            return trim(saved)
        }
        return fallbackAPIBase
    }

    private static func trim(_ value: String) -> String {
        var out = value.trimmingCharacters(in: .whitespacesAndNewlines)
        while out.hasSuffix("/") { out.removeLast() }
        return out
    }
}
