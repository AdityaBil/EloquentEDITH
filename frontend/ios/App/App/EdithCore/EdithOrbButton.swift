import UIKit

/// Compact Eloquent Edith Orb sphere for the iOS keyboard top bar.
/// Obsidian glass core, gold/lime radial glow, EE serif glyph, state ring,
/// warm-gold issue badge, and a light haptic tick on tap.
public final class EdithOrbButton: UIButton {
    public enum OrbState {
        case idle, checking, clean, issues, cooldown

        var ringColor: UIColor {
            switch self {
            case .idle: return EdithTheme.lime.withAlphaComponent(0.35)
            case .checking: return EdithTheme.oxbloodLight
            case .clean: return EdithTheme.lime
            case .issues: return EdithTheme.gold
            case .cooldown: return EdithTheme.error
            }
        }
    }

    public var orbState: OrbState = .idle {
        didSet {
            setNeedsDisplay()
            updatePulse()
            updateAccessibility()
        }
    }

    public var badgeCount: Int = 0 {
        didSet {
            setNeedsDisplay()
            updateAccessibility()
        }
    }

    private let pulseLayer = CAShapeLayer()
    private let impact = UIImpactFeedbackGenerator(style: .light)

    public override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        layer.masksToBounds = false
        layer.shadowColor = EdithTheme.lime.cgColor
        layer.shadowOpacity = 0.28
        layer.shadowRadius = 8
        layer.shadowOffset = .zero
        pulseLayer.fillColor = UIColor.clear.cgColor
        pulseLayer.strokeColor = EdithTheme.oxbloodLight.cgColor
        pulseLayer.lineWidth = 1.6
        pulseLayer.opacity = 0
        layer.addSublayer(pulseLayer)
        addTarget(self, action: #selector(tapped), for: .touchDown)
        isAccessibilityElement = true
        updateAccessibility()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    @objc private func tapped() {
        impact.impactOccurred()
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let side = min(bounds.width, bounds.height)
        layer.cornerRadius = side / 2
        let inset: CGFloat = 1
        pulseLayer.frame = bounds
        pulseLayer.path = UIBezierPath(ovalIn: bounds.insetBy(dx: inset, dy: inset)).cgPath
    }

    private func updateAccessibility() {
        let status: String
        switch orbState {
        case .idle: status = "Ready"
        case .checking: status = "Checking"
        case .clean: status = "All clean"
        case .issues: status = "Issues found"
        case .cooldown: status = "Paused or offline"
        }
        let badge = badgeCount > 0 ? ", \(min(badgeCount, 3))\(badgeCount >= 3 ? "+" : "") issue\(badgeCount == 1 ? "" : "s")" : ""
        accessibilityLabel = "Eloquent Edith Orb. \(status)\(badge). Tap to refine text."
    }

    private func updatePulse() {
        pulseLayer.removeAllAnimations()
        guard orbState == .checking else {
            pulseLayer.opacity = 0
            return
        }
        pulseLayer.opacity = 1
        let scale = CABasicAnimation(keyPath: "transform.scale")
        scale.fromValue = 1.0
        scale.toValue = 1.22
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.9
        fade.toValue = 0.0
        let group = CAAnimationGroup()
        group.animations = [scale, fade]
        group.duration = 1.05
        group.repeatCount = .infinity
        group.timingFunction = CAMediaTimingFunction(name: .easeOut)
        pulseLayer.add(group, forKey: "orbPulse")
    }

    public override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        let side = min(rect.width, rect.height)
        let center = CGPoint(x: rect.midX, y: rect.midY)
        let radius = side / 2 - side * 0.11
        guard radius > 0 else { return }

        // Gold/lime radial glow
        let glowColor: UIColor
        switch orbState {
        case .clean: glowColor = EdithTheme.lime.withAlphaComponent(0.4)
        case .checking: glowColor = EdithTheme.oxbloodLight.withAlphaComponent(0.36)
        case .cooldown: glowColor = EdithTheme.error.withAlphaComponent(0.34)
        default: glowColor = EdithTheme.gold.withAlphaComponent(0.34)
        }
        let colors = [glowColor.cgColor, UIColor.clear.cgColor] as CFArray
        if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0.15, 1.0]) {
            ctx.saveGState()
            ctx.drawRadialGradient(
                gradient,
                startCenter: center,
                startRadius: 0,
                endCenter: center,
                endRadius: radius * 1.55,
                options: []
            )
            ctx.restoreGState()
        }

        // Obsidian glass core
        let coreRect = CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
        ctx.saveGState()
        ctx.addEllipse(in: coreRect)
        ctx.clip()
        let coreColors = [
            UIColor(red: 44 / 255, green: 50 / 255, blue: 56 / 255, alpha: 1).cgColor,
            UIColor(red: 20 / 255, green: 24 / 255, blue: 28 / 255, alpha: 1).cgColor,
            UIColor(red: 11 / 255, green: 14 / 255, blue: 17 / 255, alpha: 1).cgColor
        ] as CFArray
        if let coreGradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: coreColors, locations: [0.0, 0.55, 1.0]) {
            let start = CGPoint(x: center.x - radius * 0.35, y: center.y - radius * 0.42)
            ctx.drawRadialGradient(
                coreGradient,
                startCenter: start,
                startRadius: 0,
                endCenter: center,
                endRadius: radius * 1.7,
                options: [.drawsAfterEndLocation]
            )
        }
        ctx.restoreGState()

        // State ring + inner gold hairline
        ctx.setStrokeColor(EdithTheme.gold.withAlphaComponent(0.4).cgColor)
        ctx.setLineWidth(0.8)
        ctx.strokeEllipse(in: coreRect.insetBy(dx: 0.6, dy: 0.6))
        ctx.setStrokeColor(orbState.ringColor.cgColor)
        ctx.setLineWidth(max(1.4, side * 0.045))
        ctx.strokeEllipse(in: coreRect)

        // EE serif glyph
        let glyph = "EE" as NSString
        let font = EdithTheme.serif(radius * 0.72, bold: true)
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: orbState == .checking ? EdithTheme.ink : EdithTheme.gold,
            .kern: -radius * 0.08
        ]
        let glyphSize = glyph.size(withAttributes: attrs)
        glyph.draw(at: CGPoint(x: center.x - glyphSize.width / 2, y: center.y - glyphSize.height / 2), withAttributes: attrs)

        // Clean lime dot
        if orbState == .clean {
            let dotRadius = radius * 0.16
            let dotCenter = CGPoint(x: center.x + radius * 0.62, y: center.y + radius * 0.66)
            ctx.setFillColor(EdithTheme.bg.cgColor)
            ctx.fillEllipse(in: CGRect(x: dotCenter.x - dotRadius - 1.4, y: dotCenter.y - dotRadius - 1.4, width: (dotRadius + 1.4) * 2, height: (dotRadius + 1.4) * 2))
            ctx.setFillColor(EdithTheme.lime.cgColor)
            ctx.fillEllipse(in: CGRect(x: dotCenter.x - dotRadius, y: dotCenter.y - dotRadius, width: dotRadius * 2, height: dotRadius * 2))
        }

        // Warm-gold issue count badge
        if badgeCount > 0 {
            let label = badgeCount >= 3 ? "3+" : "\(badgeCount)"
            let badgeRadius = max(7.5, side * 0.2)
            let badgeCenter = CGPoint(x: rect.maxX - badgeRadius - 1, y: badgeRadius + 1)
            ctx.setFillColor(EdithTheme.bg.cgColor)
            ctx.fillEllipse(in: CGRect(x: badgeCenter.x - badgeRadius - 1.5, y: badgeCenter.y - badgeRadius - 1.5, width: (badgeRadius + 1.5) * 2, height: (badgeRadius + 1.5) * 2))
            ctx.setFillColor(EdithTheme.gold.cgColor)
            ctx.fillEllipse(in: CGRect(x: badgeCenter.x - badgeRadius, y: badgeCenter.y - badgeRadius, width: badgeRadius * 2, height: badgeRadius * 2))
            let badgeText = label as NSString
            let badgeAttrs: [NSAttributedString.Key: Any] = [
                .font: EdithTheme.mono(badgeRadius * 1.05, weight: .bold),
                .foregroundColor: EdithTheme.limeInk
            ]
            let size = badgeText.size(withAttributes: badgeAttrs)
            badgeText.draw(at: CGPoint(x: badgeCenter.x - size.width / 2, y: badgeCenter.y - size.height / 2), withAttributes: badgeAttrs)
        }
    }
}
