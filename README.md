# Leira PixelFX previews

Animated previews of **Leira Studio's own effects** from [Leira PixelFX](https://leira.studio/projects/leira-pixelfx), used by the effect gallery on leira.studio.

Only effects that carry the **L** badge in the app are included. Third-party effects bundled with the app are not rendered or stored here.

## Layout

| Path | Content |
| --- | --- |
| `fx/leira/<slug>.<hash>.webp` | Gallery preview, animated WebP, up to 256 px |
| `fx/leira/<slug>.<hash>-128.webp` | Smaller variant, up to 128 px (may point at the gallery file when identical) |
| `fx/leira/<slug>.<hash>-poster.webp` | Static poster |
| `manifests/<version>.json` | List of effects for one app version |
| `manifests/index.json` | Available manifests |
| `cache.json` | Render cache, so unchanged effects keep their files |
| `gen/` | Generator |
| `licenses/` | Licence and notice files copied unchanged from the app release |

File names contain a content hash, so a given URL never changes.

Each preview is rendered by the app's own Library tile player at default settings. A character or mannequin appears only where that tile shows one. Composition is the tile's; the backdrop and ground are switched off, so every image has a transparent background. Each animation is cropped with one fixed rectangle around its visible content, with a little padding.

## Automatic updates

The workflow is prepared in `docs/previews.workflow.yml.example` and is **not active yet**. To enable it, add that file as `.github/workflows/previews.yml`. It then runs every 30 minutes. It looks at the releases of `Leira-Studio/leira-pixelfx` (read-only) and generates a manifest for the public latest release and for the newest `beta-*` release when one is missing, or when the list of hidden effects in `features.json` changed.

New Leira effects are picked up automatically: the generator builds the app's own library grid and takes every tile that shows the L badge and whose licence text in the app is Leira Studio's. There is no fixed list of effects.

The website should read the manifest for the version in `releases/latest` (`latest.json` → `web.version`), so effects from a test release appear in the gallery only after that release is published. The files themselves are public in this repository as soon as they are generated.

A failed run leaves the previous manifests untouched.

Manual run:

```sh
npm ci --prefix gen
node gen/update.cjs --version 1.7.87 --jobs 4
```

To compare rendered frames with the app's Library tiles (minus backdrop and ground):

```sh
node gen/generate.cjs --html leira-web-1.7.87.html --effects effects.json --out . --dump /tmp/dump.json
node gen/verify.cjs --html leira-web-1.7.87.html --dump /tmp/dump.json --manifest manifests/1.7.87.json
```

## Licence and credits

- The previews show effects by **Leira Studio** (© 2026 Leira Studio). Sprites and animations exported with Leira PixelFX may be used free of charge, including commercially; see [licenses/LICENSE.md](licenses/LICENSE.md).
- The Hi-Bit Touring Sedan is provided by Leira Studio under the same export licence; see [licenses/NOTICE-Hi-Bit-Touring-Sedan.txt](licenses/NOTICE-Hi-Bit-Touring-Sedan.txt).
- Leira's effects were rendered with engine code adapted from pixelfx (MIT, © 2026 Patch, © 2026 Hugo Duprez / Sprite Fusion) and Hollow Crown (MIT, © 2026 rehan-remade). Those notices are kept in [licenses/LICENSE-pixelfx.txt](licenses/LICENSE-pixelfx.txt) and [licenses/NOTICE](licenses/NOTICE). Mentions of third-party effect sets in the copied files refer to the app; those effects are not in this repository.
- No fonts are included.
