# Meme Generator — Spec

Status: v1 editor core in progress (2026-12-16).

## What we're building

A public, mobile-and-desktop meme maker. Its editor is an infinite pan/zoom board built on the **HTML-in-Canvas API** (`<canvas content="drawable">` + `drawElementImage()`, stable in Chrome/Edge 157 since 2026-11-03). Browsers without it (Safari, all iOS browsers, Firefox) get a DOM renderer that produces the same memes.

## Interview decisions

| Topic | Decision |
| --- | --- |
| HTML-in-Canvas | Wanted on purpose: novelty, live in-place layers, real CSS text, a11y |
| Main value of it | **Live interactive layers**: type right on the canvas with native caret, IME, selection |
| Fallback | Required. Same editor in every browser; export may differ by a few pixels |
| Canvas model | Infinite whiteboard as a **personal workspace**, holding **frames** (one frame = one meme) with layers inside |
| Primary meme type | Classic image macros (image + top/bottom outlined caps text) |
| Audience | Public product |
| Devices | Mobile and desktop, equal priority (touch pan/pinch, tap-to-edit) |
| Storage | Local-first, no login (IndexedDB) |
| v1 output | PNG download + copy to clipboard. Animated GIF export **dropped** |
| GIF search | v1, but GIFs act as still images (frozen frame) |
| Templates | Third-party API (Imgflip `get_memes`), cached server-side in D1/R2 |
| UI languages | en + es + pt at launch |
| Monetization | None. Clean exports, no watermark, no ads |
| Look | Loud / playful (Hallmark Carnival theme, Citrus Riot palette) |
| Scaffold add-ons | All kept: MCP, oRPC/OpenAPI, Drizzle (D1), Paraglide |

## Phases

### v1a: editor core (this pass)
- Infinite board: wheel/trackpad pan, ctrl/pinch zoom, two-finger touch pinch, drag-empty-to-pan, zoom buttons + fit.
- Frames: create from upload / drop / paste (sized to image, capped at 1200px), or a blank 800x800 frame. Classic TOP/BOTTOM text added on creation.
- Layers: image (sticker) and text. Select, drag, corner-resize (images keep aspect ratio). Frames move and resize too.
- Text: click selected text (or double-click) to type in place. `contenteditable="plaintext-only"`. Style bar: font, size, fill, outline color/width, caps, alignment.
- Undo/redo, delete, keyboard shortcuts.
- Export selected frame: PNG download, copy to clipboard.
- Persist board + images to IndexedDB.
- Renderer badge shows which path is active. `?renderer=dom` forces fallback for testing.
- i18n: all UI strings via Paraglide in en/es/pt.

### v1b: content sources
- Template catalog: Worker route proxies + caches Imgflip `get_memes` into D1 (metadata) and R2 (images). Same-origin URLs keep the canvas untainted. Template picker in editor.
- GIF search: provider TBD (Giphy/Klipy; needs API key + attribution). Proxied, inserted as frozen first frame.

### v2
- Shareable links: PNG to R2, `/m/:id` page with OG image, abuse report + takedown flow.
- MCP tool `make_meme(template, texts)` → image URL. Public oRPC/OpenAPI endpoints with API keys + rate limits.
- Optional account sync.
- Animated export (GIF/MP4/WebP), animated text effects, live GIF/video bases. Needs a frame-capture pipeline; HTML-in-Canvas path + fallback strategy to be decided then.

## Architecture (v1a)

One React scene tree, two hosts:

- **CanvasHost** (HTML-in-Canvas): frame elements are `drawable` children of a full-viewport `<canvas content="drawable">`. The `paint` handler applies the camera transform and calls `drawElementImage(frame, x, y)` for each frame. The browser syncs hit-testing, so pointer events, focus and the text caret land on the real DOM elements. Camera changes call `requestPaint()`.
- **DomHost** (fallback): the same frame elements, absolutely positioned inside a CSS-transformed world `<div>`.

Pointer handling, selection overlay (screen-space DOM above both hosts), toolbar and state are shared and do not know which host is active.

**Export** clones the frame element, drops editing state, and:
- HTML-in-Canvas: puts the clone in an offscreen `content="drawable"` canvas, draws it on the next `paint`, then `toBlob()`.
- Fallback (or if the native path fails or times out): `modern-screenshot` `domToBlob()` (SVG foreignObject).

Data model (`src/editor/model.ts`): `Board { frames: Frame[], camera }`, `Frame { id, x, y, w, h, bg, layers }`, `Layer = ImageLayer | TextLayer`. Images are stored as Blobs in IndexedDB under `img:<id>` and referenced by id.

## HTML-in-Canvas gotchas (learned while building v1a)

- `drawElementImage(el, x, y)` draws the element at CSS size × (canvas.width / clientWidth), i.e. already in device pixels. With a camera transform that also includes that ratio, scale by `1/k` before drawing or everything comes out twice as big on a 2x screen.
- Drawable frames must use `overflow: clip`, not `hidden`. `hidden` makes a scroll container; focusing an overflowing child scrolls it and silently shifts the drawn content. Text layers have no `tabIndex`, and editing focus uses `preventScroll`.
- Moving a frame only changes `data-x/y` (no layout change), so no `paint` event fires; call `requestPaint()` on frame/camera changes.
- Export: clone the frame into an offscreen `content="drawable"` canvas sized 1:1 with CSS px, draw it on the next `paint`, then `toBlob()`. About 25 ms native vs about 290 ms for the `modern-screenshot` fallback.
- Text commit reads raw text nodes, not `innerText` (that bakes in CSS `text-transform`).

## Follow-ups noticed during v1a testing
- Multi-line bottom text grows downward off the frame; anchor bottom captions by their bottom edge.
- On phones the text style bar covers the lower part of the meme; auto-pan the selected layer above it.
- Locale is cookie-based with no server middleware, so SSR `<html lang>` is always `en` (warning suppressed). Add `paraglideMiddleware` when SSR pages (share links, landing) arrive.
- No layer rotation, z-order controls or duplicate yet.

## Risks / open questions

- HTML-in-Canvas API shape changed between the origin trial and the stable release; trial-era samples (`layoutsubtree`, returned transforms) are wrong. Firefox and Safari have not shipped it (Mozilla cites performance and fingerprinting concerns).
- Cross-origin images in the canvas: every external image must go through our own origin (Worker proxy / R2).
- Imgflip and GIF provider terms (attribution, caching limits) to confirm before v1b ships.
- Fallback export via foreignObject has known Safari quirks (fonts and images on first render). `modern-screenshot` handles most of them; verify on real iOS.
- Unused image blobs are never garbage-collected from IndexedDB yet.
