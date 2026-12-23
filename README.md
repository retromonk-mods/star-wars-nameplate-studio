# Star Wars Nameplate Studio

Browser-based 3D lightsaber nameplate generator for **IKEA Skådis** pegboards. Preview your nameplate live in 3D, pick from **120 canon Star Wars crests**, customize crest colors independently, and export clean, watertight, face-down **`.3MF`** files ready for Bambu Studio / OrcaSlicer.

## Features
- **Live 3D Preview** — `Default`, `Print Bed` (face-down orientation), and dimensionally accurate **`On Wall`** diorama (real 5 × 15 mm staggered IKEA Skådis slots, `503.356.18` / `905.699.31` hooks, generic lightsaber hilt, and both printed dovetail arms).
- **120 Canon Star Wars Crests** — Searchable visual gallery picker organized by faction/era.
- **37 Quick Presets** — Wookieepedia-checked Star Wars characters using a consistent `Left = Order / Core Identity` · `Right = Faction / Personal Sigil` standard.
- **Independent Crest Colors** — Pick separate colors for **Base (`_Back`)**, **Text & Border (`_First_Layer`)**, **Left Crest**, and **Right Crest**.
- **Smart Multi-Part `.3MF` Export** — Exports clean Bambu-ready `.3MF` files with native `Metadata/model_settings.config` extruder slot mapping (`2`, `3`, or `4` parts automatically) and **no `<m:colorgroup>` paint lockouts**:
  - Matching inlay colors → `<NAME>_Back` (Slot `1`), `<NAME>_First_Layer` (Slot `2`)
  - Shared custom crest color → adds `<NAME>_Crests` (Slot `3`)
  - Distinct left/right crest colors → adds `<NAME>_Left_Crest` / `<NAME>_Right_Crest` (Slots `3–4`)
- **Batch ZIP Mode** — Paste `NAME, leftKey, rightKey` lines to generate a ZIP of ready-to-print `.3MF` files.
- **Custom Font Support** — Load any `.ttf` or `.otf` font directly in the browser.
- **Included IKEA Skådis Dovetail Arms (`3.5″` reach)** — One-click downloads for `Skadis_Arm_0deg_3.5in.stl` and `Skadis_Arm_15deg_3.5in.stl` (sized for IKEA SKÅDIS hook `905.699.31` / `503.356.18`).

## Print Settings (Bambu Studio / OrcaSlicer)
### Nameplate (`.3MF`, pre-flipped face-down)
- **Layer height:** `0.20 mm` (default `0.6 mm` inlay = 3 flush layers)
- **Wall generator:** `Arachne`
- **First layer filament sequence:** `Plate Settings` → `Customize` → drag light/crest colors **above Black**
- **First layer speed:** `40–50 mm/s` on textured PEI
- **Preview check:** Set `Color scheme` to `Filament` and inspect Layer 1

### Skådis Arms (`.STL`)
- **Quantity:** `2×` per nameplate (`0°` for upper/eye-level rows, `15°` for lower rows)
- **Orientation:** Flat on side (`Z = 0–4.6 mm`), **no supports**
- **Strength:** `3–4` wall loops, `20–25%` infill

## Running Locally
Double-click `Start_Nameplate_Studio.bat` (starts a local Python HTTP server on `http://127.0.0.1:8765` and opens your browser), or run any static web server from this directory.

## Disclaimer
Fan-made display tool not affiliated with or endorsed by Lucasfilm Ltd., Disney, or IKEA.
