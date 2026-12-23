import UIKit

/// Eloquent Edith palette and type helpers shared by the app, keyboard, and share extension.
public enum EdithTheme {
    public static let bg = UIColor(red: 16 / 255, green: 19 / 255, blue: 22 / 255, alpha: 1)
    public static let surface = UIColor(red: 21 / 255, green: 25 / 255, blue: 28 / 255, alpha: 1)
    public static let elevated = UIColor(red: 27 / 255, green: 32 / 255, blue: 36 / 255, alpha: 1)
    public static let ink = UIColor(red: 241 / 255, green: 238 / 255, blue: 232 / 255, alpha: 1)
    public static let muted = UIColor(red: 150 / 255, green: 160 / 255, blue: 158 / 255, alpha: 1)
    public static let lime = UIColor(red: 212 / 255, green: 229 / 255, blue: 122 / 255, alpha: 1)
    public static let limeInk = UIColor(red: 25 / 255, green: 32 / 255, blue: 18 / 255, alpha: 1)
    public static let gold = UIColor(red: 223 / 255, green: 194 / 255, blue: 154 / 255, alpha: 1)
    public static let oxblood = UIColor(red: 140 / 255, green: 38 / 255, blue: 35 / 255, alpha: 1)
    public static let oxbloodLight = UIColor(red: 201 / 255, green: 93 / 255, blue: 85 / 255, alpha: 1)
    public static let error = UIColor(red: 224 / 255, green: 122 / 255, blue: 107 / 255, alpha: 1)

    public static func serif(_ size: CGFloat, bold: Bool = false) -> UIFont {
        let base = UIFont.systemFont(ofSize: size, weight: bold ? .bold : .semibold)
        if let descriptor = base.fontDescriptor.withDesign(.serif) {
            return UIFont(descriptor: descriptor, size: size)
        }
        return base
    }

    public static func sans(_ size: CGFloat, weight: UIFont.Weight = .regular) -> UIFont {
        UIFont.systemFont(ofSize: size, weight: weight)
    }

    public static func mono(_ size: CGFloat, weight: UIFont.Weight = .medium) -> UIFont {
        UIFont.monospacedSystemFont(ofSize: size, weight: weight)
    }

    public static func stylePill(_ view: UIView, active: Bool, radius: CGFloat = 9) {
        view.layer.cornerRadius = radius
        view.layer.borderWidth = 1
        view.layer.borderColor = (active ? lime.withAlphaComponent(0.55) : UIColor.white.withAlphaComponent(0.12)).cgColor
        view.backgroundColor = active ? lime.withAlphaComponent(0.16) : EdithTheme.elevated
    }
}
