"""Generate Android adaptive/legacy icons + splashes and iOS icons + splash
from the existing Eloquent Edith medallion icons.

Run from the repo root:
    python scripts/generate-native-assets.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICON_512 = ROOT / "frontend/public/icons/icon-512.png"
ICON_MASK = ROOT / "frontend/public/icons/icon-maskable-512.png"
BG = (16, 19, 22)  # #101316

ANDROID_RES = ROOT / "frontend/android/app/src/main/res"
IOS_ASSETS = ROOT / "frontend/ios/App/App/Assets.xcassets"


def medallion(diameter: int) -> Image.Image:
    """Circular-cropped medallion from the maskable icon on a transparent canvas."""
    src = Image.open(ICON_MASK).convert("RGB")
    w, h = src.size
    corner = src.getpixel((2, 2))
    # Bounding box of non-background pixels (the medallion + ring)
    px = src.load()
    xs, ys = [], []
    for y in range(0, h, 2):
        for x in range(0, w, 2):
            r, g, b = px[x, y]
            if abs(r - corner[0]) + abs(g - corner[1]) + abs(b - corner[2]) > 36:
                xs.append(x)
                ys.append(y)
    if xs:
        cx = (min(xs) + max(xs)) / 2.0
        cy = (min(ys) + max(ys)) / 2.0
        span = max(max(xs) - min(xs), max(ys) - min(ys)) * 1.06
    else:
        cx, cy, span = w / 2.0, h / 2.0, w * 0.86
    half = span / 2.0
    box = (int(cx - half), int(cy - half), int(cx + half), int(cy + half))
    crop = src.crop(box).resize((diameter, diameter), Image.LANCZOS)
    mask = Image.new("L", (diameter * 4, diameter * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, diameter * 4 - 1, diameter * 4 - 1), fill=255)
    mask = mask.resize((diameter, diameter), Image.LANCZOS)
    out = Image.new("RGBA", (diameter, diameter), (0, 0, 0, 0))
    out.paste(crop, (0, 0), mask)
    return out


def square_icon(size: int) -> Image.Image:
    canvas = Image.new("RGB", (size, size), BG)
    med = medallion(size)
    canvas.paste(med, (0, 0), med)
    return canvas


def round_icon(size: int) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    med = medallion(size)
    canvas.paste(med, (0, 0), med)
    return canvas


def splash(width: int, height: int) -> Image.Image:
    canvas = Image.new("RGB", (width, height), BG)
    dia = int(min(width, height) * 0.34)
    dia = max(140, min(dia, 560 if min(width, height) >= 1000 else dia))
    med = medallion(dia)
    canvas.paste(med, ((width - dia) // 2, (height - dia) // 2), med)
    return canvas


def main() -> None:
    densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

    # Android legacy launcher icons
    for name, scale in densities.items():
        folder = ANDROID_RES / f"mipmap-{name}"
        folder.mkdir(parents=True, exist_ok=True)
        legacy = int(48 * scale)
        square_icon(legacy).save(folder / "ic_launcher.png", optimize=True)
        round_icon(legacy).save(folder / "ic_launcher_round.png", optimize=True)
        # Adaptive foreground: 108dp canvas, medallion inside the 66dp safe zone
        fg = int(108 * scale)
        canvas = Image.new("RGBA", (fg, fg), (0, 0, 0, 0))
        dia = int(fg * (66.0 / 108.0))
        med = medallion(dia)
        offset = (fg - dia) // 2
        canvas.paste(med, (offset, offset), med)
        canvas.save(folder / "ic_launcher_foreground.png", optimize=True)

    # Android splash screens (keep existing pixel sizes)
    for path in sorted(ANDROID_RES.glob("drawable*/splash.png")):
        with Image.open(path) as old:
            w, h = old.size
        splash(w, h).save(path, optimize=True)

    # iOS opaque 1024x1024 app icon
    app_icon_dir = IOS_ASSETS / "AppIcon.appiconset"
    app_icon_dir.mkdir(parents=True, exist_ok=True)
    square_icon(1024).save(app_icon_dir / "AppIcon-512@2x.png", optimize=True)

    # iOS splash images (2732x2732, full-bleed #101316 + medallion)
    splash_dir = IOS_ASSETS / "Splash.imageset"
    for fname in ("splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"):
        splash(2732, 2732).save(splash_dir / fname, optimize=True)

    print("Generated Android mipmaps + splash drawables and iOS icon + splash assets.")


if __name__ == "__main__":
    main()
