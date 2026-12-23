import Foundation

public struct EdithCEFRWord: Codable {
    public let level: String
    public let word: String
    public let partOfSpeech: String
    public let gloss: String
    public let example: String
}

public struct EdithCEFRLadder: Codable {
    public let id: String
    public let theme: String
    public let subtitle: String
    public let entries: [EdithCEFRWord]
}

/// Offline CEFR ladders bundled from frontend/src/data/cefrLexicon.js.
public enum EdithCEFR {
    public static func load(bundle: Bundle = .main) -> [EdithCEFRLadder] {
        guard let url = bundle.url(forResource: "cefr_lexicon", withExtension: "json"),
              let data = try? Data(contentsOf: url) else {
            return []
        }
        struct Payload: Codable { let ladders: [EdithCEFRLadder] }
        return (try? JSONDecoder().decode(Payload.self, from: data))?.ladders ?? []
    }
}
