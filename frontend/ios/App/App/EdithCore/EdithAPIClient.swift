import Foundation
import UIKit

public struct EdithGrammarChange: Codable, Hashable {
    public let original: String
    public let replacement: String
    public let category: String
    public let reason: String
}

public struct EdithGrammarResponse: Codable {
    public let original: String
    public var corrected: String
    public let is_clean: Bool
    public let changes: [EdithGrammarChange]
    public var latency_seconds: Double?
    public var cached: Bool?
}

public struct EdithSynonym: Codable {
    public let term: String
    public let nuance: String
    public let example: String
}

public struct EdithGenerateResponse: Codable {
    public let main_text: String?
    public let notes: String?
    public let synonyms: [EdithSynonym]?
    public var latency_seconds: Double?
    public var cached: Bool?
}

public enum EdithAPIError: Error, LocalizedError {
    case rateLimited(retryAfter: Int, message: String)
    case server(message: String)
    case offline
    case empty

    public var errorDescription: String? {
        switch self {
        case .rateLimited(_, let message): return message
        case .server(let message): return message
        case .offline: return "Offline or API unreachable. Try again."
        case .empty: return "Add some text first."
        }
    }
}

/// URLSession client for the Orb / keyboard / share extension.
/// - Ephemeral configuration: no cookies, no URL cache, no disk persistence.
/// - LRU cache is memory-only (max 20), wiped on app background, screen lock, and stop.
/// - Cancelling a `Task` cancels the underlying URLSessionDataTask.
/// - Bodies are never logged.
public final class EdithAPIClient {
    public static let shared = EdithAPIClient()

    private let session: URLSession
    private let lock = NSLock()
    private var cache: [String: (data: Data, at: Date)] = [:]
    private var order: [String] = []
    private var activeTask: URLSessionDataTask?
    private var cooldownUntil: Date?
    private let cacheMax = 20
    private let cacheTTL: TimeInterval = 120

    public init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 42
        configuration.waitsForConnectivity = false
        session = URLSession(configuration: configuration)
    }

    // MARK: - Warmup

    /// Fire GET /health?warm=1 to put TLS connections in the keep-alive pool.
    public func warmup(completion: ((String) -> Void)? = nil) {
        guard let url = URL(string: "\(EdithConfig.apiBaseURL)/health?warm=1") else { return }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 8)
        request.httpMethod = "GET"
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        session.dataTask(with: request) { data, response, error in
            var engine = "offline"
            if let data = data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let value = json["engine"] as? String,
               (response as? HTTPURLResponse)?.statusCode == 200 {
                engine = value
            }
            _ = error
            DispatchQueue.main.async { completion?(engine) }
        }.resume()
    }

    // MARK: - Lifecycle

    public func cancelActive() {
        lock.lock()
        activeTask?.cancel()
        activeTask = nil
        lock.unlock()
    }

    public func wipe() {
        lock.lock()
        cache.removeAll()
        order.removeAll()
        lock.unlock()
    }

    public func isCoolingDown() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard let until = cooldownUntil else { return false }
        return Date() < until
    }

    private func remainingCooldown() -> Int {
        lock.lock()
        defer { lock.unlock() }
        guard let until = cooldownUntil else { return 0 }
        return max(0, Int(ceil(until.timeIntervalSinceNow)))
    }

    private func setCooldown(seconds: Int) {
        lock.lock()
        cooldownUntil = Date().addingTimeInterval(TimeInterval(max(1, seconds)))
        lock.unlock()
    }

    // MARK: - Cache

    private func cachedData(for key: String) -> Data? {
        lock.lock()
        defer { lock.unlock() }
        guard let entry = cache[key], Date().timeIntervalSince(entry.at) < cacheTTL else {
            cache.removeValue(forKey: key)
            order.removeAll { $0 == key }
            return nil
        }
        order.removeAll { $0 == key }
        order.append(key)
        return entry.data
    }

    private func store(_ data: Data, for key: String) {
        lock.lock()
        defer { lock.unlock() }
        cache[key] = (data, Date())
        order.removeAll { $0 == key }
        order.append(key)
        while order.count > cacheMax {
            let oldest = order.removeFirst()
            cache.removeValue(forKey: oldest)
        }
    }

    // MARK: - Requests

    private func post(path: String, body: [String: Any]) async throws -> Data {
        let cooldown = remainingCooldown()
        if cooldown > 0 {
            throw EdithAPIError.rateLimited(retryAfter: cooldown, message: "Rate limited. Try again in \(cooldown)s.")
        }
        guard let url = URL(string: "\(EdithConfig.apiBaseURL)\(path)") else { throw EdithAPIError.offline }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 32)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data, Error>) in
                let task = self.session.dataTask(with: request) { data, response, error in
                    if let error = error {
                        let ns = error as NSError
                        if ns.code == NSURLErrorCancelled {
                            continuation.resume(throwing: CancellationError())
                        } else {
                            continuation.resume(throwing: EdithAPIError.offline)
                        }
                        return
                    }
                    guard let http = response as? HTTPURLResponse else {
                        continuation.resume(throwing: EdithAPIError.offline)
                        return
                    }
                    let payload = data ?? Data()
                    let detail = ((try? JSONSerialization.jsonObject(with: payload)) as? [String: Any])?["detail"] as? String
                    if http.statusCode == 429 {
                        let retry = Int(http.value(forHTTPHeaderField: "Retry-After") ?? "") ?? 15
                        self.setCooldown(seconds: retry)
                        continuation.resume(throwing: EdithAPIError.rateLimited(
                            retryAfter: retry,
                            message: detail ?? "Too many checks. Try again in \(retry)s."
                        ))
                    } else if !(200...299).contains(http.statusCode) {
                        continuation.resume(throwing: EdithAPIError.server(message: detail ?? "Request failed (\(http.statusCode))."))
                    } else {
                        continuation.resume(returning: payload)
                    }
                }
                self.lock.lock()
                self.activeTask?.cancel()
                self.activeTask = task
                self.lock.unlock()
                task.resume()
            }
        } onCancel: {
            self.cancelActive()
        }
    }

    // MARK: - Grammar

    public func checkGrammar(
        text rawText: String,
        level: String = "minimal",
        temperature: Double = 0.0,
        maxTokens: Int = 512
    ) async throws -> EdithGrammarResponse {
        let text = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw EdithAPIError.empty }
        let clampedTemp = (min(1.5, max(0.0, temperature)) * 100.0).rounded() / 100.0
        let clampedMax = min(2048, max(128, maxTokens))
        let key = "g|\(level)|\(clampedTemp)|\(clampedMax)|\(text)"
        let decoder = JSONDecoder()
        if let hit = cachedData(for: key), var response = try? decoder.decode(EdithGrammarResponse.self, from: hit) {
            response.cached = true
            response.latency_seconds = 0
            return response
        }
        var payload: [String: Any] = [
            "text": text,
            "level": level,
            "temperature": clampedTemp
        ]
        if clampedMax != 512 {
            payload["max_tokens"] = clampedMax
        }
        let data = try await post(path: "/api/grammar", body: payload)
        var response = try decoder.decode(EdithGrammarResponse.self, from: data)
        response.cached = false
        store(data, for: key)
        return response
    }

    // MARK: - Generate

    public func generate(mode: String, text rawText: String, style: String = "Natural C2") async throws -> EdithGenerateResponse {
        let text = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw EdithAPIError.empty }
        let key = "w|\(mode)|\(style)|\(text)"
        let decoder = JSONDecoder()
        if let hit = cachedData(for: key), var response = try? decoder.decode(EdithGenerateResponse.self, from: hit) {
            response.cached = true
            response.latency_seconds = 0
            return response
        }
        let data = try await post(path: "/api/generate", body: [
            "mode": mode,
            "text": text,
            "style": style,
            "alternatives": 6,
            "temperature": 0.7,
            "max_tokens": 768
        ])
        var response = try decoder.decode(EdithGenerateResponse.self, from: data)
        response.cached = false
        store(data, for: key)
        return response
    }
}

/// Deterministic, dependency-free text fixing shared by keyboard and share extension.
public enum EdithTextFixer {
    public static func applyAll(original: String, changes: [EdithGrammarChange]) -> String {
        var out = original
        for change in changes where !change.original.isEmpty {
            if let range = out.range(of: change.original) {
                out.replaceSubrange(range, with: change.replacement)
            }
        }
        return out
    }

    public static func categoryColor(_ category: String) -> UIColor {
        switch category {
        case "spelling": return EdithTheme.oxbloodLight
        case "phrasing", "clarity": return EdithTheme.lime
        default: return EdithTheme.gold
        }
    }
}
