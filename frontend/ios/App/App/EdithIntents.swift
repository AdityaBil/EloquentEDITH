import Foundation
import AppIntents

/// "Enhance Text with Eloquent Edith" — works with Siri, the Action Button, and Back Tap.
@available(iOS 16.0, *)
struct EnhanceTextIntent: AppIntent {
    static var title: LocalizedStringResource = "Enhance Text with Eloquent Edith"
    static var description = IntentDescription("Raise a sentence to precise, natural C2 English with Eloquent Edith.")
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Text", description: "The sentence or paragraph to refine")
    var text: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return .result(dialog: "Give me a sentence to enhance.")
        }
        do {
            let result = try await EdithAPIClient.shared.generate(
                mode: "enhance",
                text: String(trimmed.prefix(6000)),
                style: "Natural C2"
            )
            let refined = (result.main_text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return .result(dialog: refined.isEmpty ? "No refinement came back. Try again." : "\(refined)")
        } catch {
            return .result(dialog: "Eloquent Edith could not reach the API: \(error.localizedDescription)")
        }
    }
}

/// "Check Grammar with Eloquent Edith" — returns the corrected text and issue count.
@available(iOS 16.0, *)
struct CheckGrammarIntent: AppIntent {
    static var title: LocalizedStringResource = "Check Grammar with Eloquent Edith"
    static var description = IntentDescription("Fix spelling, grammar, and punctuation with Eloquent Edith.")
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Text", description: "The text to grammar-check")
    var text: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return .result(dialog: "Give me some text to check.")
        }
        do {
            let result = try await EdithAPIClient.shared.checkGrammar(
                text: String(trimmed.prefix(2000)),
                level: "minimal"
            )
            if result.is_clean || result.changes.isEmpty {
                return .result(dialog: "All clean. \(result.corrected)")
            }
            let fixed = EdithTextFixer.applyAll(original: result.original, changes: result.changes)
            return .result(dialog: "Fixed \(result.changes.count) issue\(result.changes.count == 1 ? "" : "s"). \(fixed)")
        } catch {
            return .result(dialog: "Eloquent Edith could not reach the API: \(error.localizedDescription)")
        }
    }
}

@available(iOS 16.0, *)
struct EdithShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: EnhanceTextIntent(),
            phrases: [
                "Enhance text with \(.applicationName)",
                "Refine this sentence with \(.applicationName)"
            ],
            shortTitle: "Enhance Text",
            systemImageName: "sparkles"
        )
        AppShortcut(
            intent: CheckGrammarIntent(),
            phrases: [
                "Check grammar with \(.applicationName)",
                "Fix grammar with \(.applicationName)"
            ],
            shortTitle: "Check Grammar",
            systemImageName: "checkmark.seal"
        )
    }
}
