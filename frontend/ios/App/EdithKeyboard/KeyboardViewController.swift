import UIKit

/// Eloquent Edith custom keyboard (UIInputViewController).
///
/// Apple does not allow overlays over other apps, so the glowing Orb lives in
/// the keyboard top bar. It reads `textDocumentProxy` only while in active use
/// (manual Orb tap, or 600 ms debounce when Live check is ON), applies fixes
/// inline with deleteBackward() + insertText(), and never stores draft text.
final class KeyboardViewController: UIInputViewController {

    private let orbButton = EdithOrbButton(frame: .zero)
    private let titleLabel = UILabel()
    private let statusLabel = UILabel()
    private let liveButton = UIButton(type: .system)
    private let disclosureLabel = UILabel()
    private let panel = UIStackView()
    private let modeControl = UISegmentedControl(items: ["Grammar", "Enhance", "Synonyms", "Polish"])
    private let resultView = UITextView()
    private let applyButton = UIButton(type: .system)
    private let copyButton = UIButton(type: .system)
    private let keysStack = UIStackView()

    private var heightConstraint: NSLayoutConstraint!
    private var panelOpen = false
    private var symbolsMode = false
    private var shiftOn = false
    private var mode = "grammar"
    private var liveCheck = false
    private var currentTask: Task<Void, Never>?
    private var debounceTask: Task<Void, Never>?
    private var activeSnapshot = ""
    private var lastFixed = ""
    private var lastCopy = ""
    private var lastChecked = ""
    private let api = EdithAPIClient.shared
    private let modes = ["grammar", "enhance", "synonyms", "polish"]

    private let letterRows: [[String]] = [
        ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
        ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
        ["z", "x", "c", "v", "b", "n", "m"]
    ]
    private let symbolRows: [[String]] = [
        ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
        ["-", "/", ":", ";", "(", ")", "$", "&", "@", "\""],
        [".", ",", "?", "!", "'", "#", "%", "+", "="]
    ]

    private var baseHeight: CGFloat { (hasFullAccess ? 286 : 324) }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = EdithTheme.bg
        liveCheck = UserDefaults(suiteName: EdithConfig.appGroup)?.bool(forKey: "edith_keyboard_live") ?? false

        let root = UIStackView()
        root.axis = .vertical
        root.spacing = 6
        root.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(root)

        NSLayoutConstraint.activate([
            root.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 6),
            root.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -6),
            root.topAnchor.constraint(equalTo: view.topAnchor, constant: 6),
            root.bottomAnchor.constraint(lessThanOrEqualTo: view.bottomAnchor, constant: -4)
        ])

        heightConstraint = view.heightAnchor.constraint(equalToConstant: baseHeight)
        heightConstraint.priority = UILayoutPriority(999)
        heightConstraint.isActive = true

        root.addArrangedSubview(buildTopBar())
        root.addArrangedSubview(buildDisclosure())
        root.addArrangedSubview(buildPanel())
        root.addArrangedSubview(buildKeys())

        panel.isHidden = true
        rebuildKeys()
        refreshOrb()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        api.warmup { [weak self] engine in
            guard let self = self else { return }
            if engine == "ready" {
                self.statusLabel.text = "engine hot"
            } else if engine == "offline" {
                self.statusLabel.text = "offline"
            } else {
                self.statusLabel.text = "warming"
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        cancelPending()
    }

    // MARK: - UI builders

    private func buildTopBar() -> UIView {
        let bar = UIStackView()
        bar.axis = .horizontal
        bar.alignment = .center
        bar.spacing = 8

        titleLabel.text = "Eloquent Edith"
        titleLabel.font = EdithTheme.serif(14, bold: true)
        titleLabel.textColor = EdithTheme.gold
        titleLabel.setContentHuggingPriority(.required, for: .horizontal)

        orbButton.translatesAutoresizingMaskIntoConstraints = false
        orbButton.widthAnchor.constraint(equalToConstant: 34).isActive = true
        orbButton.heightAnchor.constraint(equalToConstant: 34).isActive = true
        orbButton.addTarget(self, action: #selector(orbTapped), for: .touchUpInside)

        statusLabel.text = "warm"
        statusLabel.font = EdithTheme.mono(9)
        statusLabel.textColor = EdithTheme.muted
        statusLabel.textAlignment = .right
        statusLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        liveButton.titleLabel?.font = EdithTheme.mono(9, weight: .bold)
        liveButton.contentEdgeInsets = UIEdgeInsets(top: 5, left: 8, bottom: 5, right: 8)
        liveButton.addTarget(self, action: #selector(toggleLive), for: .touchUpInside)
        styleLiveButton()
        liveButton.setContentHuggingPriority(.required, for: .horizontal)

        bar.addArrangedSubview(titleLabel)
        bar.addArrangedSubview(orbButton)
        bar.addArrangedSubview(statusLabel)
        bar.addArrangedSubview(liveButton)
        return bar
    }

    private func buildDisclosure() -> UIView {
        disclosureLabel.text = "Allow Full Access in Settings → General → Keyboard → Keyboards → Eloquent Edith to refine text. Used only for HTTPS API calls. Nothing is logged or saved. Password and OTP fields never use custom keyboards."
        disclosureLabel.numberOfLines = 0
        disclosureLabel.font = EdithTheme.sans(9.5)
        disclosureLabel.textColor = EdithTheme.gold
        disclosureLabel.backgroundColor = EdithTheme.oxblood.withAlphaComponent(0.18)
        disclosureLabel.layer.cornerRadius = 8
        disclosureLabel.layer.masksToBounds = true
        disclosureLabel.isHidden = hasFullAccess
        return disclosureLabel
    }

    private func buildPanel() -> UIView {
        panel.axis = .vertical
        panel.spacing = 6
        panel.isLayoutMarginsRelativeArrangement = true
        panel.layoutMargins = UIEdgeInsets(top: 6, left: 6, bottom: 6, right: 6)
        panel.backgroundColor = EdithTheme.surface
        panel.layer.cornerRadius = 12
        panel.layer.borderWidth = 1
        panel.layer.borderColor = EdithTheme.gold.withAlphaComponent(0.25).cgColor

        modeControl.selectedSegmentIndex = 0
        modeControl.selectedSegmentTintColor = EdithTheme.lime.withAlphaComponent(0.22)
        modeControl.setTitleTextAttributes([.foregroundColor: EdithTheme.muted, .font: EdithTheme.mono(10, weight: .bold)], for: .normal)
        modeControl.setTitleTextAttributes([.foregroundColor: EdithTheme.lime, .font: EdithTheme.mono(10, weight: .bold)], for: .selected)
        modeControl.addTarget(self, action: #selector(modeChanged), for: .valueChanged)
        panel.addArrangedSubview(modeControl)

        resultView.isEditable = false
        resultView.isScrollEnabled = true
        resultView.backgroundColor = EdithTheme.bg
        resultView.textColor = EdithTheme.ink
        resultView.font = EdithTheme.serif(14)
        resultView.layer.cornerRadius = 9
        resultView.layer.borderWidth = 1
        resultView.layer.borderColor = UIColor.white.withAlphaComponent(0.08).cgColor
        resultView.textContainerInset = UIEdgeInsets(top: 8, left: 6, bottom: 8, right: 6)
        resultView.heightAnchor.constraint(equalToConstant: 84).isActive = true
        resultView.text = "Tap the Orb to refine what you are typing."
        panel.addArrangedSubview(resultView)

        let actions = UIStackView()
        actions.axis = .horizontal
        actions.spacing = 8
        actions.distribution = .fillEqually
        styleAction(applyButton, title: "Apply fix", primary: true)
        applyButton.addTarget(self, action: #selector(applyTapped), for: .touchUpInside)
        styleAction(copyButton, title: "Copy", primary: false)
        copyButton.addTarget(self, action: #selector(copyTapped), for: .touchUpInside)
        actions.addArrangedSubview(applyButton)
        actions.addArrangedSubview(copyButton)
        panel.addArrangedSubview(actions)
        return panel
    }

    private func styleAction(_ button: UIButton, title: String, primary: Bool) {
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = EdithTheme.mono(10.5, weight: .bold)
        button.setTitleColor(primary ? EdithTheme.limeInk : EdithTheme.ink, for: .normal)
        button.backgroundColor = primary ? EdithTheme.lime : EdithTheme.elevated
        button.layer.cornerRadius = 8
        button.heightAnchor.constraint(equalToConstant: 32).isActive = true
    }

    private func buildKeys() -> UIView {
        keysStack.axis = .vertical
        keysStack.spacing = 6
        keysStack.distribution = .fillEqually
        return keysStack
    }

    private func rebuildKeys() {
        keysStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let rows = symbolsMode ? symbolRows : letterRows

        for (rowIndex, row) in rows.enumerated() {
            let rowStack = UIStackView()
            rowStack.axis = .horizontal
            rowStack.spacing = 5
            rowStack.distribution = .fillEqually

            if rowIndex == 2 {
                let shift = makeFunctionKey(symbolsMode ? "⇧" : (shiftOn ? "⇧" : "⇧"), action: #selector(shiftTapped), highlighted: shiftOn)
                rowStack.addArrangedSubview(shift)
            }

            for key in row {
                let button = makeKey(key)
                rowStack.addArrangedSubview(button)
            }

            if rowIndex == 2 {
                rowStack.addArrangedSubview(makeFunctionKey("⌫", action: #selector(deleteTapped), highlighted: false))
            }
            keysStack.addArrangedSubview(rowStack)
        }

        let bottom = UIStackView()
        bottom.axis = .horizontal
        bottom.spacing = 5
        bottom.distribution = .fillProportionally

        let switchKey = makeFunctionKey(symbolsMode ? "ABC" : "123", action: #selector(symbolsTapped), highlighted: false)
        switchKey.widthAnchor.constraint(equalToConstant: 44).isActive = true
        bottom.addArrangedSubview(switchKey)

        let globe = makeFunctionKey("🌐", action: #selector(globeTapped), highlighted: false)
        globe.widthAnchor.constraint(equalToConstant: 42).isActive = true
        bottom.addArrangedSubview(globe)

        let space = makeKey(" ")
        space.setTitle("space", for: .normal)
        space.titleLabel?.font = EdithTheme.sans(12)
        space.setContentHuggingPriority(.defaultLow, for: .horizontal)
        bottom.addArrangedSubview(space)

        let ret = makeFunctionKey("return", action: #selector(returnTapped), highlighted: true)
        ret.widthAnchor.constraint(equalToConstant: 68).isActive = true
        bottom.addArrangedSubview(ret)
        keysStack.addArrangedSubview(bottom)
    }

    private func makeKey(_ value: String) -> UIButton {
        let button = UIButton(type: .system)
        let title = value == " " ? "space" : (shiftOn && !symbolsMode ? value.uppercased() : value)
        button.setTitle(title, for: .normal)
        button.setTitleColor(EdithTheme.ink, for: .normal)
        button.titleLabel?.font = EdithTheme.sans(18, weight: .medium)
        button.backgroundColor = EdithTheme.elevated
        button.layer.cornerRadius = 6
        button.layer.borderWidth = 0.5
        button.layer.borderColor = UIColor.white.withAlphaComponent(0.07).cgColor
        button.heightAnchor.constraint(equalToConstant: 40).isActive = true
        button.addTarget(self, action: #selector(keyTapped(_:)), for: .touchUpInside)
        return button
    }

    private func makeFunctionKey(_ title: String, action: Selector, highlighted: Bool) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = title == "return" ? EdithTheme.mono(10, weight: .bold) : EdithTheme.sans(15, weight: .medium)
        button.setTitleColor(highlighted ? EdithTheme.limeInk : EdithTheme.gold, for: .normal)
        button.backgroundColor = highlighted ? EdithTheme.lime : EdithTheme.surface
        button.layer.cornerRadius = 6
        button.layer.borderWidth = 0.5
        button.layer.borderColor = UIColor.white.withAlphaComponent(0.08).cgColor
        button.heightAnchor.constraint(equalToConstant: 40).isActive = true
        button.addTarget(self, action: action, for: .touchUpInside)
        return button
    }

    private func styleLiveButton() {
        liveButton.setTitle(liveCheck ? "Live ON" : "Live OFF", for: .normal)
        liveButton.setTitleColor(liveCheck ? EdithTheme.lime : EdithTheme.muted, for: .normal)
        EdithTheme.stylePill(liveButton, active: liveCheck, radius: 8)
    }

    // MARK: - Orb + panel state

    private func refreshOrb() {
        liveButton.isHidden = mode != "grammar"
        applyButton.isHidden = mode == "synonyms"
    }

    private func openPanel() {
        panelOpen = true
        panel.isHidden = false
        heightConstraint.constant = baseHeight + 168
    }

    private func closePanel() {
        panelOpen = false
        panel.isHidden = true
        heightConstraint.constant = baseHeight
    }

    private func cancelPending() {
        currentTask?.cancel()
        currentTask = nil
        debounceTask?.cancel()
        debounceTask = nil
        api.cancelActive()
    }

    // MARK: - Refinement

    override func textDidChange(_ textInput: UITextInput?) {
        super.textDidChange(textInput)
        guard liveCheck, mode == "grammar", hasFullAccess else { return }
        debounceTask?.cancel()
        debounceTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 600_000_000)
            if Task.isCancelled { return }
            await MainActor.run {
                guard let self = self, self.liveCheck else { return }
                self.runRefinement()
            }
        }
    }

    private func captureContext() -> String {
        let before = textDocumentProxy.documentContextBeforeInput ?? ""
        let limit = mode == "grammar" ? 2000 : 6000
        return String(before.suffix(limit)).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    @objc private func orbTapped() {
        api.warmup { [weak self] engine in
            guard let self = self else { return }
            if engine == "ready" { self.statusLabel.text = "engine hot" }
        }
        if panelOpen {
            cancelPending()
            closePanel()
            orbButton.orbState = .idle
            orbButton.badgeCount = 0
            return
        }
        openPanel()
        if !hasFullAccess {
            orbButton.orbState = .cooldown
            resultView.text = "Allow Full Access in Settings to refine text. Eloquent Edith uses it only for HTTPS API calls and never stores your words."
            statusLabel.text = "full access off"
            return
        }
        runRefinement()
    }

    private func runRefinement() {
        guard hasFullAccess else {
            orbButton.orbState = .cooldown
            return
        }
        let snapshot = captureContext()
        guard !snapshot.isEmpty else {
            statusLabel.text = "nothing to check"
            resultView.text = "Type in the text field, then tap the Orb."
            orbButton.orbState = .idle
            orbButton.badgeCount = 0
            return
        }
        if mode == "grammar" && snapshot.count < 2 {
            orbButton.orbState = .idle
            return
        }
        if mode == "grammar" && snapshot == lastChecked && !lastFixed.isEmpty && currentTask == nil {
            return
        }

        currentTask?.cancel()
        api.cancelActive()
        activeSnapshot = snapshot
        let targetMode = mode
        orbButton.orbState = .checking
        orbButton.badgeCount = 0
        statusLabel.text = targetMode == "grammar" ? "checking…" : "refining…"

        currentTask = Task { [weak self] in
            guard let self = self else { return }
            do {
                if targetMode == "grammar" {
                    let res = try await self.api.checkGrammar(text: snapshot, level: "minimal")
                    if Task.isCancelled { return }
                    let fixed = EdithTextFixer.applyAll(original: res.original, changes: res.changes)
                    await MainActor.run {
                        self.handleGrammar(res, fixed: fixed)
                    }
                } else {
                    let res = try await self.api.generate(mode: targetMode, text: snapshot, style: "Natural C2")
                    if Task.isCancelled { return }
                    await MainActor.run {
                        self.handleGenerate(res, mode: targetMode)
                    }
                }
                await MainActor.run { self.currentTask = nil }
            } catch is CancellationError {
                return
            } catch {
                await MainActor.run {
                    self.currentTask = nil
                    self.orbButton.orbState = .cooldown
                    self.orbButton.badgeCount = 0
                    let message = (error as? EdithAPIError)?.errorDescription ?? error.localizedDescription
                    self.statusLabel.text = "rate limited"
                    self.resultView.text = message
                }
            }
        }
    }

    private func handleGrammar(_ res: EdithGrammarResponse, fixed: String) {
        lastChecked = activeSnapshot
        let ms = Int((res.latency_seconds ?? 0) * 1000)
        if res.is_clean || res.changes.isEmpty {
            lastFixed = res.original
            lastCopy = res.original
            orbButton.orbState = .clean
            orbButton.badgeCount = 0
            statusLabel.text = res.cached == true ? "cached · 0ms" : "all clean"
            resultView.text = "✓ All clean\n\(res.corrected)"
            resultView.textColor = EdithTheme.ink
        } else {
            lastFixed = fixed
            lastCopy = fixed
            orbButton.orbState = .issues
            orbButton.badgeCount = res.changes.count
            statusLabel.text = res.cached == true ? "cached · 0ms" : "\(max(1, ms))ms"
            let lines = res.changes.prefix(3).map { "\($0.original) → \($0.replacement)" }.joined(separator: "\n")
            resultView.text = "\(res.changes.count) suggestion\(res.changes.count == 1 ? "" : "s")\n\(fixed)\n\n\(lines)"
            resultView.textColor = EdithTheme.ink
        }
        applyButton.isHidden = false
        applyButton.setTitle("Apply fix", for: .normal)
    }

    private func handleGenerate(_ res: EdithGenerateResponse, mode: String) {
        let ms = Int((res.latency_seconds ?? 0) * 1000)
        statusLabel.text = res.cached == true ? "cached · 0ms" : "\(max(1, ms))ms"
        orbButton.orbState = .clean
        orbButton.badgeCount = 0
        if mode == "synonyms" {
            let items = res.synonyms ?? []
            lastFixed = ""
            lastCopy = items.map { "\($0.term)\n\($0.nuance)\nExample: \($0.example)" }.joined(separator: "\n\n")
            resultView.text = items.isEmpty
                ? "No synonyms returned. Try one word."
                : items.map { "\($0.term) — \($0.nuance)" }.joined(separator: "\n")
            applyButton.isHidden = true
            copyButton.isHidden = false
            return
        }
        let main = (res.main_text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        lastFixed = main
        lastCopy = main
        resultView.text = main.isEmpty ? "No refined text returned." : main
        applyButton.isHidden = main.isEmpty
        applyButton.setTitle("Apply text", for: .normal)
        copyButton.isHidden = false
    }

    private func applyFixedText(_ fixed: String) {
        guard !fixed.isEmpty, !activeSnapshot.isEmpty else { return }
        let currentBefore = textDocumentProxy.documentContextBeforeInput ?? ""
        guard currentBefore.hasSuffix(activeSnapshot) else {
            // Text moved since the snapshot: never replace the wrong characters.
            statusLabel.text = "text changed — tap Orb"
            return
        }
        currentTask?.cancel()
        for _ in 0..<activeSnapshot.count {
            textDocumentProxy.deleteBackward()
        }
        textDocumentProxy.insertText(fixed)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        orbButton.orbState = .clean
        orbButton.badgeCount = 0
        lastChecked = ""
        closePanel()
    }

    // MARK: - Actions

    @objc private func applyTapped() {
        applyFixedText(lastFixed)
    }

    @objc private func copyTapped() {
        let payload = lastCopy.isEmpty ? resultView.text ?? "" : lastCopy
        guard !payload.isEmpty else { return }
        UIPasteboard.general.string = payload
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        statusLabel.text = "copied"
    }

    @objc private func modeChanged() {
        let index = modeControl.selectedSegmentIndex
        guard index >= 0, index < modes.count else { return }
        mode = modes[index]
        lastChecked = ""
        refreshOrb()
        if panelOpen {
            cancelPending()
            orbButton.orbState = .idle
            orbButton.badgeCount = 0
            if hasFullAccess { runRefinement() } else { orbButton.orbState = .cooldown }
        }
    }

    @objc private func toggleLive() {
        liveCheck.toggle()
        UserDefaults(suiteName: EdithConfig.appGroup)?.set(liveCheck, forKey: "edith_keyboard_live")
        styleLiveButton()
        if !liveCheck {
            debounceTask?.cancel()
            api.cancelActive()
            if !panelOpen {
                orbButton.orbState = .idle
                orbButton.badgeCount = 0
            }
        } else if hasFullAccess {
            runRefinement()
        }
    }

    // MARK: - Keys

    @objc private func keyTapped(_ sender: UIButton) {
        guard let title = sender.title(for: .normal) else { return }
        let text: String
        if title == "space" {
            text = " "
        } else if shiftOn && !symbolsMode && title.count == 1 {
            text = title.lowercased()
            shiftOn = false
            rebuildKeys()
        } else {
            text = title
        }
        textDocumentProxy.insertText(text)
    }

    @objc private func shiftTapped() {
        shiftOn.toggle()
        rebuildKeys()
    }

    @objc private func symbolsTapped() {
        symbolsMode.toggle()
        shiftOn = false
        rebuildKeys()
    }

    @objc private func deleteTapped() {
        textDocumentProxy.deleteBackward()
    }

    @objc private func returnTapped() {
        textDocumentProxy.insertText("\n")
    }

    @objc private func globeTapped() {
        advanceToNextInputMode()
    }
}
