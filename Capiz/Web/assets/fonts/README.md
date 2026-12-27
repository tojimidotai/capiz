# Bundled fonts

Capiz bundles only faces whose licenses allow redistribution:

- **`google/`** — SIL Open Font License 1.1 subsets from Google Fonts (see each `*-OFL.txt` file).
  Space Grotesk is the Capiz brand/display face.
- **JetBrains Mono** (`JetBrainsMono-*.woff2`) — SIL Open Font License 1.1. The Capiz code face.
- **Courier Prime** (`CourierPrime-Regular.woff2`) — SIL Open Font License 1.1. Legacy `HermesMono` fallback.

The Hermes Browser Extension's "Rules" (Blaze Type, commercially licensed to Nous Research), "Sigurd" and
"Collapse" faces are **not** included. Their `@font-face` names in `sidepanel.css` resolve to bundled OFL
faces so older stored font settings keep rendering.

The subsets under `google/` are copied unchanged from the Hermes Browser Extension; no font file was modified here.
