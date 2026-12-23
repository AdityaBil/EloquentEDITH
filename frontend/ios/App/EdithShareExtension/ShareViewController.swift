import UIKit
import UniformTypeIdentifiers

/// Share & Action Extension: select text anywhere -> Share -> Eloquent Edith.
/// Compact dark modal with Grammar / Enhance / Synonyms / Polish, Copy, and
/// "Open in App" through an ephemeral App Group buffer (wiped on read + expiry).
final class ShareViewController: UIViewController {

    private let orb = EdithOrbButton(frame: .zero)
    private let titleLabel = UILabel()
    private let statusLabel = UILabel()
    private let modeControl = UISegmentedControl(items: ["Grammar", "Enhance", "Synonyms", "Polish"])
    private let sourceView = UITextView()
    private let resultView = UITextView()
    private let copyButton = UIButton(type: .system)
    private let openButton = UIButton(type: .system)
    private let doneButton = UIButton(type: .system)

    private let modes = ["grammar", "enhance", "synonyms", "polish"]
    private var mode = "grammar"
    private var resultText = ""
    private var task: Task<Void, Never>?
    private let api = EdithAPIClient.shared

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = EdithTheme.bg
        buildUI()
        extractText()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        api.warmup { [weak self] engine in
            if engine == "ready" { self?.statusLabel.text = "engine hot" }
        }
    }

    deinit {
        task?.cancel()
    }

    // MARK: - UI

    private func buildUI() {
        let card = UIStackView()
        card.axis = .vertical
        card.spacing = 10
        card.isLayoutMarginsRelativeArrangement = true
        card.layoutMargins = UIEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
        card.backgroundColor = EdithTheme.surface
        card.layer.cornerRadius = 18
        card.layer.borderWidth = 1
        card.layer.borderColor = EdithTheme.gold.withAlphaComponent(0.28).cgColor
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        NSLayoutConstraint.activate([
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            card.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 14),
            card.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -14)
        ])

        // Header row
        let header = UIStackView()
        header.axis = .horizontal
        header.alignment = .center
        header.spacing = 8

        orb.translatesAutoresizingMaskIntoConstraints = false
        orb.widthAnchor.constraint(equalToConstant: 30).isActive = true
        orb.heightAnchor.constraint(equalToConstant: 30).isActive = true

        titleLabel.text = "Eloquent Edith"
        titleLabel.font = EdithTheme.serif(16, bold: true)
        titleLabel.textColor = EdithTheme.ink

        statusLabel.text = "warm"
        statusLabel.font = EdithTheme.mono(9)
        statusLabel.textColor = EdithTheme.muted
        statusLabel.textAlignment = .right

        doneButton.setTitle("Done", for: .normal)
        doneButton.titleLabel?.font = EdithTheme.mono(10, weight: .bold)
        doneButton.setTitleColor(EdithTheme.muted, for: .normal)
        doneButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)

        header.addArrangedSubview(orb)
        header.addArrangedSubview(titleLabel)
        header.addArrangedSubview(statusLabel)
        header.addArrangedSubview(doneButton)
        card.addArrangedSubview(header)

        // Mode pills
        modeControl.selectedSegmentIndex = 0
        modeControl.selectedSegmentTintColor = EdithTheme.lime.withAlphaComponent(0.22)
        modeControl.setTitleTextAttributes([.foregroundColor: EdithTheme.muted, .font: EdithTheme.mono(10, weight: .bold)], for: .normal)
        modeControl.setTitleTextAttributes([.foregroundColor: EdithTheme.lime, .font: EdithTheme.mono(10, weight: .bold)], for: .selected)
        modeControl.addTarget(self, action: #selector(modeChanged), for: .valueChanged)
        card.addArrangedSubview(modeControl)

        // Source text (editable so the user can trim before refining)
        sourceView.backgroundColor = EdithTheme.bg
        sourceView.textColor = EdithTheme.ink
        sourceView.font = EdithTheme.sans(13)
        sourceView.layer.cornerRadius = 10
        sourceView.layer.borderWidth = 1
        sourceView.layer.borderColor = UIColor.white.withAlphaComponent(0.08).cgColor
        sourceView.textContainerInset = UIEdgeInsets(top: 8, left: 6, bottom: 8, right: 6)
        sourceView.heightAnchor.constraint(equalToConstant: 64).isActive = true
        card.addArrangedSubview(sourceView)

        // Result
        resultView.isEditable = false
        resultView.isScrollEnabled = true
        resultView.backgroundColor = EdithTheme.bg
        resultView.textColor = EdithTheme.ink
        resultView.font = EdithTheme.serif(15)
        resultView.layer.cornerRadius = 10
        resultView.layer.borderWidth = 1
        resultView.layer.borderColor = EdithTheme.lime.withAlphaComponent(0.2).cgColor
        resultView.textContainerInset = UIEdgeInsets(top: 9, left: 6, bottom: 9, right: 6)
        resultView.heightAnchor.constraint(equalToConstant: 108).isActive = true
        resultView.text = "Refining…"
        card.addArrangedSubview(resultView)

        // Actions
        let actions = UIStackView()
        actions.axis = .horizontal
        actions.spacing = 8
        actions.distribution = .fillEqually
        styleButton(copyButton, title: "Copy", primary: false)
        copyButton.addTarget(self, action: #selector(copyTapped), for: .touchUpInside)
        styleButton(openButton, title: "Open in App", primary: true)
        openButton.addTarget(self, action: #selector(openInAppTapped), for: .touchUpInside)
        actions.addArrangedSubview(copyButton)
        actions.addArrangedSubview(openButton)
        card.addArrangedSubview(actions)

        let hint = UILabel()
        hint.text = "Copied or handed-off text is never saved. The app buffer wipes as soon as it is read."
        hint.font = EdithTheme.sans(9.5)
        hint.textColor = EdithTheme.muted
        hint.numberOfLines = 0
        card.addArrangedSubview(hint)
    }

    private func styleButton(_ button: UIButton, title: String, primary: Bool) {
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = EdithTheme.mono(10.5, weight: .bold)
        button.setTitleColor(primary ? EdithTheme.limeInk : EdithTheme.ink, for: .normal)
        button.backgroundColor = primary ? EdithTheme.lime : EdithTheme.elevated
        button.layer.cornerRadius = 9
        button.heightAnchor.constraint(equalToConstant: 36).isActive = true
    }

    // MARK: - Text input

    private func extractText() {
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        for item in items {
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { [weak self] payload, _ in
                        let text: String
                        if let value = payload as? String {
                            text = value
                        } else if let attributed = payload as? NSAttributedString {
                            text = attributed.string
                        } else if let data = payload as? Data, let decoded = String(data: data, encoding: .utf8) {
                            text = decoded
                        } else {
                            text = ""
                        }
                        DispatchQueue.main.async {
                            guard let self = self else { return }
                            self.sourceView.text = String(text.prefix(6000))
                            self.runRefinement()
                        }
                    }
                    return
                }
            }
        }
        DispatchQueue.main.async { [weak self] in
            self?.statusLabel.text = "no text found"
            self?.resultView.text = "Select text and share it to Eloquent Edith."
        }
    }

    private func runRefinement() {
        let text = (sourceView.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            resultView.text = "Add some text first."
            return
        }
        task?.cancel()
        api.cancelActive()
        let targetMode = mode
        orb.orbState = .checking
        orb.badgeCount = 0
        statusLabel.text = "checking…"
        resultView.text = "Refining…"

        task = Task { [weak self] in
            guard let self = self else { return }
            do {
                if targetMode == "grammar" {
                    let res = try await self.api.checkGrammar(text: String(text.suffix(2000)), level: "minimal")
                    if Task.isCancelled { return }
                    let fixed = EdithTextFixer.applyAll(original: res.original, changes: res.changes)
                    await MainActor.run {
                        if res.is_clean || res.changes.isEmpty {
                            self.resultText = res.original
                            self.resultView.text = "✓ All clean\n\(res.corrected)"
                            self.orb.orbState = .clean
                            self.orb.badgeCount = 0
                            self.statusLabel.text = "all clean"
                        } else {
                            self.resultText = fixed
                            self.resultView.text = fixed
                            self.orb.orbState = .issues
                            self.orb.badgeCount = res.changes.count
                            self.statusLabel.text = "\(res.changes.count) suggestion\(res.changes.count == 1 ? "" : "s")"
                        }
                        self.openButton.isEnabled = !self.resultText.isEmpty
                    }
                } else {
                    let res = try await self.api.generate(mode: targetMode, text: String(text.suffix(6000)), style: "Natural C2")
                    if Task.isCancelled { return }
                    await MainActor.run {
                        self.orb.orbState = .clean
                        self.orb.badgeCount = 0
                        if targetMode == "synonyms" {
                            let items = res.synonyms ?? []
                            self.resultText = items.map { "\($0.term) — \($0.nuance)" }.joined(separator: "\n")
                            self.resultView.text = self.resultText.isEmpty ? "No synonyms returned." : self.resultText
                            self.statusLabel.text = "\(items.count) synonyms"
                        } else {
                            let main = (res.main_text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            self.resultText = main
                            self.resultView.text = main.isEmpty ? "No refined text returned." : main
                            self.statusLabel.text = "ready"
                        }
                        self.openButton.isEnabled = !self.resultText.isEmpty
                    }
                }
                await MainActor.run { self.task = nil }
            } catch is CancellationError {
                return
            } catch {
                await MainActor.run {
                    self.task = nil
                    self.orb.orbState = .cooldown
                    self.orb.badgeCount = 0
                    self.statusLabel.text = "offline or rate limited"
                    self.resultView.text = (error as? EdithAPIError)?.errorDescription ?? error.localizedDescription
                }
            }
        }
    }

    // MARK: - Actions

    @objc private func modeChanged() {
        let index = modeControl.selectedSegmentIndex
        guard index >= 0, index < modes.count else { return }
        mode = modes[index]
        runRefinement()
    }

    @objc private func copyTapped() {
        let payload = resultText.isEmpty ? (sourceView.text ?? "") : resultText
        guard !payload.isEmpty else { return }
        UIPasteboard.general.string = payload
        statusLabel.text = "copied"
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }

    @objc private func openInAppTapped() {
        let payload = resultText.isEmpty ? (sourceView.text ?? "") : resultText
        guard !payload.isEmpty else { return }
        // Ephemeral App Group handoff; the app wipes it on read and it expires in 120 s.
        EdithEphemeralBuffer.store(text: payload, mode: mode == "grammar" ? "enhance" : mode)
        if let url = URL(string: "\(EdithConfig.urlScheme)://share") {
            // NSExtensionContext.open is extension-safe. If iOS declines to open the
            // host app from a Share extension, the buffer stays for the next app launch
            // (read once by getPendingSharedText, then wiped).
            extensionContext?.open(url, completionHandler: { _ in })
        }
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }

    @objc private func closeTapped() {
        task?.cancel()
        api.cancelActive()
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
}
