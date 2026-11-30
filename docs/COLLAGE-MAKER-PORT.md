# Web port feasibility — Collage Maker

> **Where this document came from.** It was written against the standalone Android app in
> `~/collage-maker` / the probe in `~/feasibility-probe`, before any of it lived in this
> repository. It is kept here verbatim because it is the record of *what was verified and how* —
> the ported modules that now ship in `apps/pwa/src/collage/core/` are the ones it describes, and
> the parts it says cannot be verified on the build device (iOS Safari, real fingers, HEIC) are
> still unverified. Paths in it refer to those two original directories.

**Question:** how hard is it to build a web ("portal") equivalent of this Android app?

**Answer: this is a straightforward port, not a rewrite — and most of it already exists.** 78% of
the app's 175 behavioural tests describe Android-free code, and I have ported that code to
TypeScript and got **137 of those 175 tests green** under Node. More importantly, the **real ported
`GridEditor`** — not a stand-in — drives a real Canvas 2D renderer in a real Chromium, and I
confirmed the thing renders, merges, undoes and exports, with the exported pixels checked rather
than the byte count.

The one genuinely lossy area is **fonts**, and the one genuinely risky target is **iOS Safari**.
Everything else is mechanical.

This document separates what was **verified here** from what **cannot be verified on this device**
— the distinction matters, because the app's own README shows four separate bug reports caused by
assumptions about the platform.

---

## 1. What was actually verified (and how)

No browser existed on this device at the start. I installed one (`chromium` 158.0.8127.88 from the
Termux x11 repo, aarch64 — 164 MB) and drove it headlessly. That changed the report from "this
should work" to "this does work, here is the pixel".

| Claim | How it was verified | Result |
| --- | --- | --- |
| The Android-free logic layer ports to TypeScript unchanged in behaviour | Ported 13 modules (plus the rewritten gesture machine), ported their original JUnit tests verbatim, ran under `node --test` | **137 of the original 175 JVM tests green**, no test weakened or dropped |
| The port is bit-faithful, not merely close | Compiled the **unmodified** `GridPartition.kt` with `kotlinc` on this device, ran a 176-line deterministic trace through both implementations and diffed | **175/176 lines byte-identical**; the one difference is a 32-bit-int overflow path unreachable through the real API |
| …and the editor behaves identically too | Compiled the real `CollageState.kt` + `GridEditor.kt` (+ partition, photo, text box) and replayed **2,500 randomised editor operations** through both, including 508 out-of-grid calls that must throw | **2,549 trace lines, 0 differences** — identical state, identical undo depth, identical exception messages |
| The saved-state format is byte-identical to Android's | Wrote a Java-exact `Float.toString` (half-to-even ties, Java layout) and verified against OpenJDK 21 over 2.2 M float32 values plus a reference serialized state | **Character-for-character identical**; a JVM-produced state deserialises in the port and re-serialises to the same bytes |
| A real browser renders the collage | `chrome --headless=new --screenshot` at a 412×860 phone viewport | Screenshot below; grid, merged tile, rotated/zoomed photo, empty cell, shared borders, fitted text all correct |
| Gestures still drive the app | The 8-mode touch state machine, rewritten on Pointer Events, exercised by 26 headless tests **and** driven live in the browser | Drag-from-empty-tile previews a merge; drag-from-photo-tile is a photo gesture (the documented rule), not a merge |
| …and the DOM adapter in front of it works | 5 cases dispatching **real `PointerEvent`s** at the page, asserting on **canvas pixels** as well as state | Pinch `→ scale 2`, twist `→ 89.0°`, off-canvas second finger also works, chrome touches ignored — see §5.4, where the first run of this test failed |
| The *ported* editor really drives the app | The prototype instantiates the ported `GridEditor`; merge, framing, undo and text all go through it | Merge returned the actual `Region{row:0,col:0,rowSpan:1,colSpan:2}`; undo removed the framing edit and left the merge intact |
| Export is WYSIWYG and correct | Encoded a 1080×1080 JPEG, **decoded it back**, and sampled pixels | Corner = `255,255,253` (the half-border bleed); merged tile interior = `194,119,51` (photo, **no seam** — the shared-border rule holds in the export); centre = the text box |
| Export scales to 4K | Probed the largest square canvas this browser allocates and writes | **8192×8192** available (Android app caps at 4096 for heap reasons that do not bind here) |
| TypeScript runs with no build step for tests | Node 26 strips types natively | `node --test 'test/**/*.test.ts'` straight from `.ts` |

### Beyond the port: what the browser run proved

The export seam check deserves emphasis, because it is the one claim that could not have been made
from unit tests. The app derives borders from *boundaries between tiles* (`GridLattice`) so a merged
tile has no internal line. In the exported JPEG, a pixel on the boundary that used to separate the
two merged cells samples **photo colour, not border colour**. The rendering rule survived the
platform change.

---

## 2. The shape of the existing code is the reason this is cheap

The decisive fact is not any web API. It is that this app was built with its behaviour in pure
Kotlin and only its *painting* in Android:

```
6,357 lines of Kotlin across 29 files
├── 1,991 lines (31%)  Android-free: partition, editor, geometry, lattice, fit, export
│                      planning, zoom, text geometry, rotation snap, EXIF read/write
└── 4,366 lines (69%)  Android platform: views, drawing, pickers, permissions, MediaStore
```

And the test suite is weighted even harder toward the portable half: **2,472 lines, 175 `@Test`
methods**, essentially none of which need a device.

| Test file | `@Test` | Status |
| --- | --- | --- |
| GridEditorTest | 39 | ✅ ported, green |
| GridPartitionTest | 20 | ✅ ported, green |
| TextRotationSnapTest | 16 | ✅ ported, green |
| CollageStateTest | 12 | ✅ ported, green |
| GridGeometryTest | 10 | ✅ ported, green |
| CanvasZoomTest | 9 | ✅ ported, green |
| ExportPlanTest | 9 | ✅ ported, green |
| JpegExifReaderTest | 9 | portable, not yet ported |
| LocationProviderTest | 9 | platform-bound |
| GridLatticeTest | 8 | ✅ ported, green |
| ColourWheelMathTest | 7 | portable, not yet ported |
| TextBoxGeometryTest | 7 | ✅ ported, green |
| ExportSizeTest | 5 | ✅ ported, green |
| JpegExifWriterTest | 5 | portable, not yet ported |
| GridStyleStoreTest | 4 | platform-bound (the logic inside is portable) |
| PhotoExifTest | 4 | platform-bound |
| PhotoFitTest | 2 | ✅ ported, green |
| **Total** | **175** | |

So: **137 green now, 21 portable and untouched (the colour wheel and the two EXIF modules), 17
genuinely platform-bound.** That last group describes Android permission and API plumbing that the
web does not need — not behaviour that has to be reimplemented. The ported suite is **172 tests**
(137 originals plus 23 new gesture tests and a few additions covering paths `require` makes
assertable on the web).

The `GridEditor` port is the most convincing single result: all **39** of its JVM tests pass
verbatim, which means merge-survivor selection, the undo history and its 200-entry limit, the
largest-empty-tile-first multi-pick rule, and photo move/swap all survived the language change
without being reinterpreted.

A note on how faithful the port is: `GridEditor`, `CollageState` and the rest are not "similar
logic". The `GridPartition` port reproduces Kotlin's exact `require` messages, its exact
`deserialize` accept/reject decisions (including `"+3x+3"` accepted but `" 3x3"` rejected), and its
label arithmetic up to `rowLabel(2147483647) = "FXSHRXX"`. The strongest single result is the
editor differential: 2,500 randomised operations — merges, multi-picks, moves, reframes, text edits,
undos, resets, restores — replayed through the compiled Kotlin and through the port, diffing
**2,549 trace lines with zero differences**, including the 508 deliberately out-of-grid calls that
have to throw on both sides with the same message.

That differential also settled a question I had expected to answer with a caveat. The saved-state
string turned out to be **byte-identical to Kotlin's**, not merely self-consistent: the only hard
part is `Float.toString`, which prints *floats* with Java's half-to-even tie rule and layout, where
`String(0.1 + 0.2)` gives `0.30000000000000004` and a naive port silently diverges. The port builds
the exact decimal expansion with `BigInt` and rounds ties to even. It was verified against OpenJDK
21 over 2.2 M float32 values.

Worth being precise about what that buys. Android only ever writes this string into an in-process
`Bundle` for `onSaveInstanceState` — it is never a file on disk — so byte-compatibility is not a
user-facing import feature today. What it *is* is the strongest available proof that the two
implementations mean the same thing, and it becomes a real migration path the moment the app
persists collages, which is the first item on its own "Next steps" list.

---

## 3. Layer-by-layer mapping

### 3.1 Direct swaps — no design work

| Android | Web | Notes |
| --- | --- | --- |
| `Canvas` + `Paint` | `CanvasRenderingContext2D` | Same model: transforms, clip, path, fill, stroke |
| `Paint` antialiasing | on by default | — |
| `StaticLayout` line breaking | *must be written* (~40 lines) | The only real gap in the text path: see §5.1 |
| `LruCache` of bitmaps | `Map<string, ImageBitmap>` | Browsers manage the memory; `close()` bitmaps you drop |
| `ImageDecoder` (EXIF-correct, downscaled) | `createImageBitmap(file, {resizeWidth})` | **applies EXIF orientation by default** (`imageOrientation: "from-image"`) — verified against the spec |
| `Bitmap.compress(JPEG, 95)` | `canvas.toBlob(cb, 'image/jpeg', 0.95)` | Baseline; also gives WebP free |
| `SharedPreferences` | `localStorage` / IndexedDB | — |
| `onSaveInstanceState` + custom serialiser | IndexedDB | **Better**: survives process death, see §4.1 |
| `MediaStore` gallery insert | `<a download>` | Plus `navigator.share({files})` as an enhancement |
| `performHapticFeedback` | `navigator.vibrate` | Android only; degrades to nothing on iOS |
| `colors.xml` | CSS custom properties | — |
| Material dialogs / SeekBars | `<dialog>`, `<input type=range>` | Mechanical UI work |
| `postDelayed` timers | `setTimeout` | Already abstracted in the port — see §3.3 |

### 3.2 Real rewrites — but bounded and, crucially, testable

**`GridCanvasView` (1,389 lines) — the drawing and the touch state machine.**

The drawing is a faithful transcription: same order (cell fill → photos → lattice → labels → text →
overlay), same "one rectangle for the whole grid, not one per tile" optimisation, same
half-border-stroke extension at run ends. My prototype's `drawCollage()` is ~120 lines and produced
the screenshot in §1.

The touch handling is where the port earns its keep. `MotionEvent` delivers **all** pointers in one
event; Pointer Events deliver **one pointer per event**. So the state machine had to be rewritten —
but I rewrote it as a **pure reducer over pointer samples**: no DOM, no canvas, no timers. Time is
passed in and the machine reports when it wants to be called again.

That single decision converts the riskiest component into something testable in `node --test`, and
it made the two time-dependent behaviours testable for the first time on either platform:

- **Long-press to delete a photo** — a finger held still sends *no events at all*, so the gesture
  can only complete via an explicit `advance(now)`.
- **The one-second hold that snaps a text box onto a cardinal** — same trap, same solution.

The original Android app tests the *snap arithmetic* with a fake clock (`TextRotationSnapTracker`)
but cannot test the gesture around it, because that lives in a `View`. On the web both are headless
tests. I verified the snap fires at exactly 1000 ms and not at 600 ms, and that the box does not
snap the instant it enters the 5° window.

**`MainActivity` (1,346 lines) — screen wiring.** Mostly becomes ordinary DOM event handlers. The
parts with real content: the photo picker, the appearance/text/export dialogs, and the export
pipeline.

**Platform glue to delete outright.** `ImageStore` (156 lines), `CollageExporter`'s MediaStore half,
`GridStyleStore`'s storage half, `Diagnostics` (86) — plus the entire location-permission apparatus
(§4.2).

### 3.3 What surprised the port

Two things a clean rewrite would have got wrong, both caught by porting rather than redesigning:

1. **`Float` is 32-bit and `number` is 64-bit.** `GridGeometry` floors the cell size and the grid
   origin to whole pixels. Reproduce that with doubles and you get a different `floor()` at a
   boundary. The port applies `Math.fround` at every Kotlin `Float` boundary; without it the
   all-pixel grid rule would drift. This is real porting cost that a from-scratch implementation
   would never have paid attention to.
2. **Kotlin's `roundToInt` rounds ties toward +∞** (`Math.round`), not away from zero. I briefed an
   agent the wrong way round; the agent checked the stdlib and corrected me. Worth knowing before
   anyone hand-writes the export sizing.

Also worth knowing: Kotlin's **type system was doing real work**. `Cell(row, col)` cannot hold a
fraction on Android. In TypeScript it can, and a fractional cell silently writes at a non-integer
array index — which JS ignores rather than throwing, so a partition built from fractional cells
returns the *wrong* region instead of failing. The port adds an explicit integer guard, because on
the web nothing else will.

---

## 4. Where the web version is *better* than the app

### 4.1 The app's number-one limitation disappears

The README's first limitation is: *"Photos are not persisted to disk… after the process is killed,
the tiles come back empty."* That is a consequence of Android's temporary URI read grants — not of
any design choice.

A web page holds the picked `File`/`Blob`, and IndexedDB stores Blobs durably. Reload, process kill,
phone reboot — the collage and its photos come back. The Android app's "Next steps" list starts
with exactly this, and on the web it is a storage call rather than a feature.

### 4.2 The GPS saga collapses

The README documents **four consecutive bug reports** about the exported JPEG's location: a
partially-redacted EXIF read, a permission that had to be requested at the right moment, a
coarse-position fuzz of ~2 km, and a stale cached fix 2 km from where the phone was. The cause of
most of it is `MediaProvider`, which strips GPS from photos handed to apps without
`ACCESS_MEDIA_LOCATION` — and strips it *unconditionally* for photo-picker URIs.

On the web there is no media provider between the page and the bytes. The page reads the picked
file's own bytes, and this project's **`JpegExifReader` is already Android-free** (254 lines, 9
tests) — so it ports directly and needs no `ExifInterface`, no permission, and no three-way
fallback. The same is true of **`JpegExifWriter`** (216 lines, 5 tests): stamping GPS into an
exported JPEG is `canvas.toBlob` → splice the APP1 segment → save, all with code this project
already wrote and tested.

`navigator.geolocation.getCurrentPosition` also returns a **timestamp and an accuracy radius**, so
the app's "a position must be recent" and "approximate is not good enough" rules become explicit
checks rather than defensive archaeology — and there is no coarse-vs-fine fuzz to explain.

> **One claim here I could not verify.** Whether Android Chrome's *own* file picker serves the
> original bytes or a redacted copy is a genuinely open question — if Chrome uses the Android Photo
> Picker (`ACTION_PICK_IMAGES`), MediaProvider's redaction rules could still apply before the blob
> reaches the page. This matters only for GPS-in-photo on Android, it must be tested on a real
> device, and it is a five-minute test: pick a known-geotagged photo and read bytes 0–64 kB. I am
> flagging it rather than asserting it because a confident wrong claim here is precisely how the
> four Android bug reports happened.

### 4.3 Everything else that comes free

- **No install and instant updates** — a `git push`, and every user is current on next load. No
  APK to sideload (the app currently requires copying an APK to shared storage and tapping it
  because SELinux blocks `adb install` from Termux).
- **Three export formats instead of two**, with WebP available; and the 4096 px ceiling can be
  raised — this browser allocated an 8192² canvas.
- **A share sheet** — `navigator.share({files: [png]})` sends the finished collage straight to
  Messages/Instagram/Photos, which the Android app cannot do.
- **The colour picker gets easier** — sampling a colour out of the collage snapshot is
  `getImageData`, so the zoomable sample-with-eyedropper works without re-rendering into a bitmap
  (the app renders the snapshot at 2× on-screen size to avoid sampling a blurry upscale; the web
  can just render once at high resolution).
- **Decode and encode off the main thread** — `OffscreenCanvas` + `createImageBitmap` + Workers,
  which is cleaner than the app's `Executors` + `Handler` pairing.

---

## 5. Where the web version is *worse*, and what it costs

### 5.1 Fonts — the real fidelity gap

The text feature offers **ten Android platform families**, and the app is careful to name them
explicitly because a device default may have no italic face. On the web:

| Picker entry | Web status |
| --- | --- |
| Sans serif (`sans-serif`) | generic exists, but resolves to a *different* face per OS/browser |
| Serif (`serif`) | same caveat |
| Monospace (`monospace`) | same caveat |
| Light (`sans-serif-light`) | **no web equivalent** — approximable with `font-weight: 300` on a face the user may not have |
| Medium (`sans-serif-medium`) | **no web equivalent** (`font-weight: 500`, same caveat) |
| Condensed (`sans-serif-condensed`) | **no web equivalent** (`font-stretch`, poorly supported) |
| Small caps (`sans-serif-smallcaps`) | **no web equivalent**; `font-variant-caps: small-caps` synthesises faux caps, visibly different |
| Serif mono (`serif-monospace`) | **no such family or CSS generic** |
| Casual (`casual`) | **no web equivalent** — needs a bundled face |
| Script (`cursive`) | a CSS generic most browsers **no longer implement** |

So six of ten have no equivalent by name, and the other four render a different face than on
Android. There is also an inversion the port surfaced: on Android the light/medium/condensed/
small-caps families have **no italic face**, so italics fall back to *upright* glyphs; browsers
**synthesise an oblique**. Same setting, different result.

**This cannot be fixed by porting code.** Two options: bundle webfonts (~200–400 kB for a set
covering the ten), or redefine the picker to about six families that genuinely exist on the web.
Either is a product decision, and it is the largest single source of "it looks different from the
app".

Text layout is the second-order cost: Android's `StaticLayout` does line breaking, and Canvas 2D
gives only `measureText`. The prototype implements word wrapping plus the same
largest-that-fits bisection in ~40 lines, and it works — but line-break positions will not match
Android glyph-for-glyph, so an old saved box may reflow.

### 5.2 iOS Safari is the risky target

- **Canvas area limit.** Android's 4096 cap exists for a 64 MB ARGB bitmap on a phone heap. iOS
  Safari has historically capped canvas area at **16,777,216 px** — exactly 4096×4096, i.e. right at
  the app's maximum. Modern iOS is more generous and device-dependent, so the right answer is to
  **probe at runtime** (as the prototype's `probeCanvasLimit` does: it reported 8192 here) rather
  than inherit the Android constant. This must be measured on a real iPhone.
- **No `navigator.vibrate`** — the snap-click and long-press haptics vanish on iOS.
- **Web Share needs a user gesture** and is not Baseline; the `<a download>` path must be primary.
- **Gesture oddities**: iOS Safari's own scroll/pinch handling around `touch-action: none`, and
  whether two-finger twist reaches the page intact, need device testing. This is the one part of
  the rewrite where headless tests cannot help — the synthetic pointer stream will always agree
  with itself.

### 5.3 Smaller losses and traps

- **HEIC.** Android's `ImageDecoder` handles HEIC. Safari can decode it; **Chrome generally cannot**,
  so an iPhone user's default photo format may work in Safari and fail in Chrome. Needs a real-device
  check and probably a user-facing message.
- **Performance at 32×32.** Up to 1,024 tiles and 1,024 `drawImage` calls per frame. The lattice is
  cheap (runs are merged), but a full redraw per gesture frame is the perf cliff. Mitigation: render
  the static grid layer to an offscreen canvas and recomposite only the live gesture layer. Not
  measured here — it needs a real 32×32 collage on real hardware.
- **No app-store presence.** The README's install instructions are already a sideload dance, so
  little is lost, but a PWA has no store listing.
- **32-bit ints.** Kotlin's `Int` overflow paths differ from JS doubles (a 32×32 grid is nowhere
  near it; noted for completeness).
- **`serialize` is slower than on ART.** Measured in the port: 0.3–0.5 ms for a 4×4 collage, 5.4 ms
  at 16×16, and 46 ms serialize / 80 ms deserialize for a pathological 32×32 with 1,024 framed
  photos. Fine for a save button; it argues for debounced autosave rather than a write on every
  edit.
- **Unpaired UTF-16 surrogates.** Java's UTF-8 encoder writes `?` where `TextEncoder` writes U+FFFD,
  so a text box containing a lone surrogate would serialise differently. Unreachable from a text
  input, but it is the one real divergence in the format.

---

## 5.4 The first real bug, and the class of failure it belongs to

On its first run on a real phone, the prototype would not resize a photo. The gesture machine was
correct, the committed state was correct — and the screen did not change. The cause is worth
recording, because it is a *web-specific silent failure* that an Android developer has no reflex
for:

**Canvas 2D silently ignores non-finite arguments.** The renderer computed
`fit * Math.max(photoScale, PlacedPhoto.MIN_SCALE)`. The ported module exports `MIN_SCALE` at module
level, not as a static on the class, so `PlacedPhoto.MIN_SCALE` was `undefined` and the product was
`NaN`. `ctx.scale(NaN, NaN)` does not throw and does not warn — per spec it returns without touching
the transform. So the pinch updated `CollageState` correctly, undo recorded it correctly, and every
frame drew the photo at its unzoomed size. A native `Canvas` would have thrown or drawn something
visible.

Two lessons for the build:

1. **Assert on the rendered effect, not on the state.** The state assertion passed while the feature
   was broken. The regression test now fingerprints the canvas pixels and requires them to change
   when framing changes.
2. **A silent no-op is the default failure mode on this platform.** `ctx.scale`, `ctx.rotate`,
   `ctx.setTransform` and friends all ignore bad arguments happily. The web layer needs the
   equivalent of the app's `require` calls at its own boundaries.

Three further adapter bugs were found and fixed in the same pass, all of which also present as "the
gesture does nothing":

| Cause | Effect | Fix |
| --- | --- | --- |
| `setPointerCapture` threw (`NotFoundError`) inside the `pointerdown` handler, before the machine ran | The second finger of a pinch was never seen; the handler aborted silently | Guarded; failures counted and exposed as a diagnostic |
| Listeners bound to the canvas only | A pinch whose far finger lands on the header or footer (easy on a phone) silently did nothing | Listeners moved to `document`; the first finger must start on the grid, later fingers may land anywhere while a gesture runs |
| `touch-action: none` on the canvas only, and a zoomable viewport | The browser can claim a two-finger pinch for page zoom, so the page never sees it | `touch-action: none` on `html`/`body` too, `user-scalable=no` |

A second bug, reported immediately after the first, came from the same seam: **repositioning a photo
showed no movement until the finger lifted.** The state was updating every frame; the renderer was
simply never told. `GestureFrame` exposed only `livePhoto`, populated during a two-finger pinch, so a
one-finger reposition had nothing live to draw and the photo sat at its stored offset until release
committed the new one. The Android view keeps these as two separate flags — `transforming` and
`panning` — and the port had collapsed them into one. The frame now reports `liveOffset` separately,
and the carried-photo ghost is drawn from the real bitmap rather than as a placeholder marker.

Both bugs lived in the same place: **the contract between the gesture machine and the renderer**,
not in either of them. That contract is where a web port of this app should expect to spend its
debugging, and it is not covered by porting the Android tests, because Android has no such seam —
the view both reads the gesture state and draws in the same class.

A third report — "export does not work" — turned out not to be a crash at all. The export path
worked and produced a correct 2160×2160 JPEG; what failed was **delivery and feedback**:

- it was a **two-step** flow — press Export, then find and press a chip that appeared in the layout,
  which reads as nothing having happened;
- a failure would have been an **unhandled rejection**, so the button would appear completely dead
  with no message — indistinguishable from a broken handler;
- the filename was `Collage-20261130101209..jpg`, with a stray separator.

All three are now fixed: the file is handed to the browser on the single press, failure paths are
caught and shown in the status line, and a **Share** button appears when `navigator.canShare` offers
the share sheet — which on a phone is the route that ends in Photos rather than in a Downloads
folder. The `canShare` capability probe is wrapped in a `try`, because a throw there would abort
module initialisation and take the whole app down.

A fifth report — the merge preview highlighted only the cell under the finger instead of the tile
the drag would create — was the frame contract failing again, in the same way as the second bug.
`GestureFrame` carried `mergeTarget` but not the anchor **cell**, so the renderer resolved the
selection from the finger's cell alone (`resolveSelection(target, target)`, which is always a
single tile). It now reports `anchorCell` as well, and the preview draws the rectangle the release
would produce, dashed, exactly as the app does.

Fixing it exposed a **methodological trap worth recording**, because it had already given me a false
pass. Production defers painting to `requestAnimationFrame` to coalesce a burst of moves into one
paint — so a headless check that dispatches an event and *immediately* samples pixels reads the
**previous** frame. The merge check initially reported that only the anchor cell was tinted, which
looked like a rendering bug but was stale pixels. Worse, the earlier "the drag redraws while the
finger is down" assertion had passed for the wrong reason: it was measuring the render triggered by
`pointerdown`, not by the drag. The checks now force a paint between event and sample, and the drag
assertion still holds — but it held by accident before, which is not the same as holding.

That is the third time on this port that a test agreed with a broken feature because it observed the
wrong thing: state instead of pixels, a chip instead of a button, and now the previous frame instead
of the current one.

A fourth report — the exported-status message reflowed and cropped the footer buttons — was a
plain layout bug with a lesson in it. The status text was a **flex sibling of the buttons**, so any
message competed with them for width; a long one wrapped, made the footer taller, and squeezed the
controls. The download chip was also an in-flow element, so it shifted the buttons again when it
appeared. Both are now **out of flow**: the status is a transient toast floating over the canvas
(pointer-events off, so it never eats a touch), the download anchor is never displayed at all, and
the footer contains only buttons. This matches the app's own rule that the only messages worth
showing are an outcome that carries an action or a long-running job — the "Ready…" boot message is
gone too.

The regression test for it is geometric rather than visual: it records every footer button's
bounding rect before and after an export and requires them to be **identical**, plus no horizontal
overflow. A screenshot would have caught the original bug, but only on the day someone looked at it.

This one is worth flagging as a category, because it is invisible to every test I had: the code was
**correct and the product was broken**. There is no assertion that fails when a feature requires an
undiscoverable second tap. Discovering it needed a human to press the button.

The lesson generalises: **the gesture machine being correct is not the same as the gesture working.**
The ported machine is driven by 176 headless tests, but all of them called it directly. The adapter
in front of it — `pointerdown` capture, event scope, CSS touch-action — is where a real pinch is
actually lost, and it needs its own test. That now exists: five cases dispatching real
`PointerEvent`s at the page, checking pinch scale, twist rotation, the off-canvas second finger, that
a touch starting on the chrome leaves the photo alone, and — the one that matters most — that the
**canvas pixels change while the finger is still down**, for both a reposition and a pinch.

A sixth check covers the other end of the same lesson: it presses the **Export button** (not
`exportAt()`), verifies the press is not swallowed by the pointer adapter, and then confirms a real
file appeared. In headless Chrome that produces
`~/Downloads/Collage-20261130-204234.jpg` — a valid 2160×2160 JPEG with SOI/EOI markers and
JFIF/ICC/SOF0 segments. "It works" is a claim about a file on disk, not about a resolved promise.

The same run records the export canvas's pixels, which removed a headless stall: re-decoding the
encoded blob through `fetch` never resolves under a virtual clock, so the check samples the
rendered canvas instead. That in turn produced a figure worth keeping — **a 4096×4096 export
succeeds here** (407 kB, seam and border pixels correct), so the app's 4096 ceiling is not a web
limit on this browser, only on iOS until measured.

## 5.5 Export options — matching the app's dialog

The first web export had no options: fixed width, and two footer buttons for JPEG and PNG. The app
puts both behind a dialog (`dialog_export.xml` + `MainActivity.showExportDialog`), and the web
version now reproduces it: **Export collage** as the title, a JPEG/PNG segmented toggle, the five
width presets (1080 / 1440 / 2160 / 2880 / 4096 px — maximum), a custom-width field, and a live
summary line — `Exports as 2160 × 2160 px JPEG` — above Cancel and Export.

The rules were ported rather than approximated, because each one is a decision the app already made:

| Rule | Why it exists |
| --- | --- |
| Opens at **2160 px** every time; only the **format** is remembered | Picking a size is a per-collage decision; picking a format is a preference |
| Choosing a preset **writes its width into the field** | One source of truth for "what width", so the summary cannot disagree with the radio |
| **Typing** a width no preset offers **clears the preset selection** | The selection must never claim a width the field does not hold |
| The summary shows the **clamped** size (`4096`, not `5000`) | `ExportSize` clamps to 320–4096 and shrinks the long side; the user should see what they will actually get *before* committing |
| The dialog **dismisses the moment the render starts** | The app drops the dialog and reports through a message; a spinner inside the dialog would be a different product |
| Height follows the grid's shape | Cells stay square, so a tall grid exports narrow-and-tall |

Adding the dialog immediately produced the next bug, and it is the same seam again — this time the
**hit test between the browser's layer stack and the gesture machine**. Tapping any control in the
dialog opened the photo picker. The cause: "did this touch start on the canvas?" was answered
*geometrically*, by asking whether the coordinates fell inside the canvas rectangle. A modal
`<dialog>` renders in the top layer **over** that rectangle, so every tap on a dialog radio was,
by coordinates, a tap on a grid cell — the machine armed a merge candidate, and lifting the finger
fired the cell-tap handler, which opens the picker.

The fix is to let the **event target** decide: only the canvas element (or a descendant) may begin a
gesture, while a finger that arrives *during* an active gesture is still accepted anywhere, because a
pinch's far finger legitimately crosses the header or footer. Coordinates answer "where", but only
the target answers "what is on top", and a canvas app needs both.

This is worth stating as a rule for the build: **never hit-test a canvas by geometry alone when
anything can be layered over it.** Modal dialogs, sheets and toasts all do exactly that, and the
failure mode is not a missed tap — it is a gesture firing on the wrong element entirely.

Implementation note: a native `<dialog>` with `showModal()` gave three things free that matter here
— top-layer rendering (a modal cannot be reflowed by the canvas or the footer, which is the bug from
§5.4), a focus trap, and Escape-to-close. It is also the reason the dialog is the one piece of chrome
that could not regress into the layout problems the status text had.

This also **removed** custom UI: the footer is now Undo / Zoom / Share / Export, matching the app's
Undo / Zoom / Export, instead of three ad-hoc export buttons.

## 5.6 Matching the app's screen

The probe's chrome was invented. It is now transcribed from `activity_main.xml`, `colors.xml`,
`themes.xml`, `dimens.xml` and the vector drawables, so the two screens line up:

| Android | Web |
| --- | --- |
| `titleText` "Collage Maker", 22sp bold + `gridSummaryText` "2 × 2 grid", 13sp secondary | same sizes and colours, from `text_primary` / `text_secondary` |
| `addTextButton`, `appearanceButton` — 48dp `IconButton`s with `ic_text` / `ic_palette` | the same SVGs, 22dp, in 48px targets |
| `newGridButton` — tonal, `ic_grid` + "New grid" | same, `secondary_container` #2A3050 with `on_secondary_container` #DDE1FF |
| `gestureHintText`, 12sp secondary, two lines | same, with the app's own wording |
| `undoButton` **filled** (accent), disabled at start; `zoomButton` + `exportButton` tonal | same, including Undo being the one filled control |
| `screen_margin` 16dp, `header_top_margin` 20dp, `footer_bottom_margin` 16dp | same, plus `env(safe-area-inset-*)` |
| Diagnostics panel (collapsed unless a crash was recorded) | not implemented — there is no in-process crash recorder to report on |

The appearance button also got a real dialog rather than being dead: the eight-entry
`SHARED_PALETTE` (grey fill, white, graphite, charcoal, accent, coral, amber, mint) as swatches plus
a custom colour, and `borderWidthDp` 0–4 in half-dp steps, persisted to `localStorage`. A visible
control that does nothing is worse than an absent one.

**One deliberate deviation.** On a 412 CSS-px phone the title and the three controls do not fit on
one line: the title needs 176 px and the controls take 219 of the 380 px available. Android's layout
has the same constraint and its `TextView` would wrap "Collage Maker" onto two lines. The web
version instead wraps the **controls** to a second row, right-aligned, so the title stays intact —
the reading order and every control are preserved, only the row break moves. This is the one place
the screen does not match the source layout, and it is a judgement call rather than a translation.

## 5.7 The text dialog

`dialog_text.xml` + `showTextDialog()` are now reproduced: a multiline field with a floating "Text"
label, a three-way alignment toggle, B/I checkboxes, the ten-entry font dropdown (each entry drawn in
its own face, as the app does), then three colour sections — text, background, border — each with the
eight palette swatches, an "any colour" swatch, and for background and border a crossed-out "None"
plus an opacity slider.

The rules were ported, not approximated, because each is an interaction decision:

| Rule | Why |
| --- | --- |
| Background/border open at **alpha 0** with the slider **disabled and dimmed** | "None" means nothing is there to make transparent |
| Picking a palette colour while alpha is 0 **restores full opacity** | Otherwise the swatch appears to do nothing |
| Opacity is stored as 0–255; the slider shows `round(a·100/255)` and writes `trunc(p·255/100)` | Kotlin's `percentOf`/`alphaOf`, including the truncation |
| Text colour is always **opaque**; only background and border carry alpha | Matches `withAlpha(textRgb, OPAQUE)` |
| Dialog is titled **Add text** or **Edit text**, and Delete appears only when editing | `isNew` drives both |
| Geometry is untouched on OK | The dialog edits content and style, never position |

Two web-specific notes. The font picker is where §5.1 bites hardest: six of the ten Android families
have no web equivalent, so each maps to the nearest CSS stack (weight for Light/Medium, narrow faces
for Condensed, and so on) — and the **canvas renderer now honours the chosen family too**, which it
did not before, so the picker is no longer decorative. And the "long-press a text box" path opens this
same dialog in edit mode rather than the app's Edit/Delete menu; Delete lives inside the dialog.

### The outline that would not turn

Twisting a text box rotated the box and its text but left the **selection outline** axis-aligned, so
the two visibly disagreed mid-gesture. The box was never the problem: the outline is drawn by the
gesture overlay, not by the box renderer, and it was the one shape not inside a rotate transform.
The app does this explicitly — `canvas.rotate(current.rotationDeg, rect.centerX(), rect.centerY())`
before drawing the outline — and the port had simply dropped it.

Diagnosis came from two screenshots rather than from reading code: at rest, background and text
rotated together perfectly (so the renderer was fine), and mid-twist the accent rectangle stayed
square (so the overlay was the culprit). One render per hypothesis, and the wrong hypothesis was
eliminated in a single look.

The regression test samples the midpoint band of the *axis-aligned* bounding box's left edge, which
for a rotated box must be background — it reads `200,204,212` and `255,255,255` (a grid border) but
never the accent stroke. A single sample was not enough: the first attempt landed exactly on a white
grid line, because the box was centred on the grid's centre line. Three samples along the edge made
the assertion honest.

### The live-frame bug, for the third time

A text box **vanished while it was being moved or resized**, reappearing on release. The renderer
drew the gesture's live frame *in place of* the box:

```ts
const shown = liveText !== null && liveText.id === box.id ? liveText : box;   // wrong
```

`LiveTextFrame` carries only `id`, centre, size and rotation — no text, no colours, no font. So
`styled.text` was `undefined`, `wrapLines` called `.split()` on it, and the draw threw **on every
frame of the gesture**. Because text is drawn last, everything else survived; only the box
disappeared, which is exactly the shape of the report. The fix overlays the live geometry onto the
real box — `{ ...box, ...liveText }` — and the drawing path now returns early on a blank text, the
way the app's `if (box.text.isBlank()) return` does.

This is the **third time** a `GestureFrame` field has been mistaken for the thing it describes: the
pinch frame had no live offset, the merge preview had no anchor, and now the text frame had no
content. The lesson is mechanical rather than clever: **a gesture frame is a delta, never a
substitute.** Every renderer that consumes one should merge it over the committed state.

The regression test counts the box's own pixels mid-gesture — 19,471 while dragging, 81,534 during
a pinch, zero errors — because a state assertion cannot see a box that is invisible.

### Bugs this surfaced

- **Duplicate element ids.** The text dialog reused `borderSwatches` from the appearance dialog, so
  `getElementById` returned the appearance dialog's container and the text border row stayed empty.
- **`[hidden]` was dead.** `button { display: inline-flex }` outranks the UA's `[hidden]` rule, so a
  Delete action that must only exist on the edit path rendered anyway. Fixed with
  `[hidden] { display: none !important }`; any element relying on the attribute was affected.
- **A self-recursive helper** (`alphaOfArgba` calling itself) — caught by the build, not by review.

## 5.8 The colour wheel

Every colour in the app — the grid's cell fill and border, and each of a text box's three colours —
opens the same picker. It is now reproduced from `dialog_colour_picker.xml`, `ColourWheelView`,
`ColourSampleView` and `ColourWheelMath`: a hue ring with a draggable knob, a saturation/value square
inside it, a preview swatch with the hex value, and the collage itself beneath, which can be tapped
(and pinched up to **24×**) to lift a colour straight out of a photo.

Geometry is the app's, not an approximation: `ringRadius = min(w,h)/2 - 4`,
`ringWidth = ringRadius × 0.22`, and a square of `(ringRadius - ringWidth) × 1.2` — which is
deliberately *larger* than the ring's inner radius, so the square tucks under the ring. Hue is read
with the same `atan2` convention as `SweepGradient` (0 at 3 o'clock, clockwise), which is also
`createConicGradient`'s convention, so the ring and the maths agree without a fudge factor.

Two details that are easy to get subtly wrong and were taken from the source:

- **Touching inside the square sets saturation/value; touching the ring sets hue; touching the empty
  gap between them does nothing.** That third case matters — without it a drag across the annulus
  snaps the hue.
- **The collage snapshot is rendered at twice the on-screen size**, capped at 2400 px on the long
  side, because the picker magnifies up to 24× and an upscaled screen grab would only magnify its own
  blur.

### The bug this surfaced, twice over

`setPointerCapture` throws `NotFoundError` when the pointer is no longer active, and an unguarded
call aborts the handler **before** the gesture logic runs — silently, because a listener's exception
never reaches the caller. That exact mistake broke the photo gestures earlier in this port; I then
repeated it in *both* of the new canvases, which is why the wheel only responded on `pointermove`
(whose handler does not capture) and why sampling the collage did nothing at all. Both now go through
one guarded `tryPointerCapture` helper. The general lesson stands: on this platform an unguarded
throw in an event listener is indistinguishable from a feature that does not work.

### The preview showed the canvas, not the collage

The picker's preview carried black bands above and below the collage. The snapshot was a grab of the
whole canvas view — and because the grid is square while the canvas is tall, the canvas's own dark
padding was baked into the image, shrinking the collage to a small square in the middle. Cropping the
snapshot to the area the collage actually occupies fixed the image; sizing the panel to the collage's
own aspect ratio removed the remaining letterboxing, so the preview is now **only** the collage.

The crop is the union of the grid rectangle and every text box's *rotated* bounding box, plus half a
border of slack, because text may hang outside the grid and the outermost stroke is centred on the
edge. The check asserts the panel's aspect matches the snapshot's to within a pixel of rounding.

This is a place the web version deliberately improves on the app: Android's `collageSnapshot()` draws
the whole view, so it frames the collage with canvas padding in exactly the same way. The web
snapshot is taken from the same `drawCollage` the screen uses, so cropping it cost nothing.

### The jump was a clamp, and the sampling was a race

Resizing or repositioning the collage in the picker made it jump around, and sampling fired while it
moved. Two independent faults, and the first was mine, not the app's:

1. **The clamp was wrong.** `ColourSampleView.clampOffsets` centres an axis whose image is *smaller*
   than the view and clamps only an axis that overflows. The port clamped unconditionally
   (`offset in [view - drawn, 0]`), so the first pinch frame forced a centred offset of +117 px to 0
   and teleported the fitted collage into the corner. Adopting the app's two-case rule removed it;
   the test now asserts every frame's transform is legal — centred when it fits, inside the edges
   when it overflows.
2. **The pinch anchor was re-derived every frame.** `sourceFocus` was computed from the *current*
   offsets, which the same handler then overwrote, so each frame anchored against an already-moved
   image and the collage crept. It now comes from the transform captured at pinch start, exactly as
   `CanvasZoom.scaleAnchored` does in the ported logic. Measured drift on the clamped axis: **0 px**.
3. **Sampling now suspends for the whole gesture.** It stops when a second finger lands and resumes
   only after **every** finger has lifted — a leftover finger from a finished pinch is still
   mid-gesture, and resuming then was the other half of the "jumping" the user saw.

Worth noting for the port: an axis that *fits* is centred by design, so it cannot hold a pinch
anchor. The test asserts the anchor only on the clamped axis, because asserting both would demand
behaviour the app itself does not have.

### A flaky test, and why it was worth chasing

The export check began failing intermittently. The cause was a fixed 400 ms sleep waiting for
`toBlob`, which is asynchronous browser work whose timing is not deterministic under a virtual clock.
It now polls for the toast to appear and then to expire. A test that passes two runs in three is
worse than no test, because it teaches you to re-run rather than to read.

## 5.9 The appearance dialog

Rebuilt from `dialog_grid_style.xml` + `showAppearanceDialog`: **Cell colour** and **Border colour**
each get a label with the rainbow "any colour" swatch on its **own line beneath it**, then the eight
palette swatches; **Border width** shows its value in accent bold on the right (`2.0 dp`) above the
slider; and the dialog ends in **Cancel / Apply**.

Three behaviours that were wrong before and now come from the source:

| Rule | Detail |
| --- | --- |
| The slider is in **half-dp steps**, 0–4 dp | `BORDER_WIDTH_STEPS = 8`, `BORDER_WIDTH_STEP_DP = 0.5`; the label formats `%.1f dp`, so step 3 reads `1.5 dp` |
| The dialog is **transactional** | The app keeps local `cellColor`/`borderColor`/`borderWidthDp` and commits in `applyStyle` on **Apply**. The web version previously restyled live on every tap, so Cancel could not undo anything |
| Colours are opaque | `withAlpha(picked, OPAQUE)` — the grid never carries transparency |

### Test isolation, learned the hard way

Two checks failed after this change and neither was an app bug. The appearance dialog writes the
style to `localStorage`, so one check that applied a coral cell colour left the *next* check
comparing pixels against a palette that was no longer the default. A `resetStyleForTests()` hook now
gives every pixel-reading check the documented default backdrop. The in-page checks had been sharing
state through the browser profile all along — it only became visible when a check started changing
persistent data.

## 5.10 The new-grid dialog

The last piece of invented UI is gone. "New grid" used two `prompt()` calls; it now opens the app's
own dialog from `dialog_grid_size.xml` + `showGridSizeDialog`: **Rows** and **Columns** sliders with
their values in accent bold on the right, a live `2 × 2 grid · 4 cells` summary, and
**Cancel / Create**.

| Rule | Detail |
| --- | --- |
| Both sliders run 1–32 | `MAX_DIMENSION = 32`, stored as `progress = dimension - 1`, so the slider's max is 31 |
| They open on the **current** grid | `rows`/`cols` are seeded from `editor.state.partition`, not from a constant |
| The summary is live | `%1$d × %2$d grid · %3$d cells`, recomputed on every move |
| Create **resets** the collage | `editor.reset(rows, cols)` — photos, texts and the undo history all go, as in the app |
| Cancel changes nothing | the whole dialog is transactional, like the appearance and export dialogs |
| The canvas zoom is **kept** | `applyGridSize` only calls `reset` + `renderGrid`, so zoom survives a new grid |

Every dialog in the app is now accounted for: export, appearance, text, colour and new grid. The
remaining web-only affordance is the Share button, which fills the footer gap the app leaves empty.

## 6. Recommended architecture

**Client-only PWA. No backend.** Nothing about this product needs a server: the photos never leave
the device, export is local, and persistence is IndexedDB. A backend would add accounts, a database
and cold starts to buy nothing.

> **Decided:** standalone app — no accounts, no cross-device sync. The portal-with-accounts tier is
> out of scope, which removes the API, the auth system and the database from this project entirely.

```
Static site (Vite + TypeScript, or plain TS)
├── ported logic layer        ← already done, already tested (src/*.ts)
├── renderer                  drawCollage(ctx, state, geometry, …)  ~150 lines
├── gesture machine           pure reducer, Pointer Events adapter    ~600 lines (done)
├── ui chrome + <dialog>s     grid size, appearance, text, export
├── workers                   decode / encode / EXIF off the main thread
├── storage                   IndexedDB: collage JSON + photo Blobs
└── manifest + service worker  installable, offline shell
```

Deployment: a **Render static site** (free, CDN, never sleeps). If the word "portal" means
*accounts and cross-device sync*, that is a second increment — Hono API + Better Auth email-OTP +
Postgres — and it should not gate the first one. The app is fully useful without an account.

Performance rule for the port: keep the **data layer free of browser assumptions** (the ported
modules already are), so a future native shell, or a CLI renderer, can reuse them unchanged.

---

## 7. Effort

The logic layer is the part people fear, and it is done and green. The remaining work is bounded,
ordinary front-end work:

| Phase | Content | State |
| --- | --- | --- |
| **P0** | Canvas renderer, gesture machine, photo pick, merge, undo, export | **prototyped and verified here, on the ported editor** |
| **P1** | Text boxes + dialogs, appearance/palette + colour wheel, zoom mode, 32×32 perf | the bulk of remaining work |
| **P2** | IndexedDB persistence, PWA manifest + service worker, share sheet | small, high value |
| **P3** | EXIF/GPS read + write, diagnostics, accessibility, iOS hardening | medium; EXIF code already exists |

Rough shape: a **working MVP is days, not weeks**, because P0 exists. **Full parity with the
Android app** — every dialog, the colour wheel with its zoomable snapshot, all four export
formats/paths, diagnostics — is a few focused weeks for one developer, and the existing JVM test
suite is the acceptance criteria for the half that matters most.

The genuinely uncertain items are not in that table: **fonts (§5.1)** is a product decision, and
**iOS Safari (§5.2)** is a testing exercise.

---

## 8. What still must be tested on a real device

Everything below is a claim I am deliberately *not* making, in the same spirit as the app's own
README honestly recording that it cannot run `logcat` on its build machine.

1. **Real fingers on real glass** — two-finger twist, the 1-second snap hold, long-press-to-delete,
   double-tap-to-reset-zoom. The state machine is tested headlessly and driven programmatically in
   the browser, but synthetic pointers always agree with themselves.
2. **iOS Safari**: canvas area limit at 4096+, gesture delivery, `position: sticky`-free layout with
   `env(safe-area-inset-*)`, install-to-home-screen, Web Share.
3. **Android Chrome**: does the file picker hand the page the original bytes (the GPS redaction
   question in §4.2)? Does HEIC decode?
4. **Performance**: a real 32×32 grid with 1,024 photos, measured frame time during a drag.
5. **Pixel-level fidelity** against the Android app for one identical collage — expected to match for
   photos, borders and cell colours, and to differ for text (fonts).
6. **PWA installability** — manifest MIME type and icon set; the manifest must be served as
   `application/manifest+json` or Chrome silently declines to offer installation.

---

## 9. Verdict

**Proceed.** The app's existing separation of pure logic from platform painting — and its 175 JVM
tests — means the expensive, subtle half (tiling, merge absorption, undo, framing, export sizing,
rotation snap, undo, EXIF) transfers with its test suite intact, which I demonstrated on 137 of
them and had corroborated by a byte-level differential trace against the real Kotlin.

Three things to go in with eyes open:

1. **Fonts will not match**, and that needs a product decision before, not after, the text feature.
2. **iOS Safari is the risk**, not the desktop or Android.
3. **The GPS feature gets *easier*, not harder** — but the one claim that it eliminates Android's
   media-provider redaction must be confirmed on a device, because that is exactly the class of
   assumption that cost this project four bug reports.

---

## Appendix — artefacts

**Port probe** (`~/feasibility-probe/`)

```
src/                 gridPartition, gridLattice, gridEditor, collageState, placedPhoto,
                     photoFit, exportSize, exportPlan, gridGeometry, canvasZoom,
                     textBox, textBoxGeometry, textRotationSnap,
                     canvasGesture (the rewritten touch state machine)
test/                176 tests, all green: `node --test 'test/**/*.test.ts'`
web/src/main.ts      the prototype: renderer + pointer plumbing + export, on the ported GridEditor
web/src/autotest.ts  in-page checks: ?autotest=1 (logic + export pixels), ?domtest=1 (real
                     PointerEvents), ?clicktest=1 (the Export button, footer geometry),
                     ?mergetest=1 (merge preview covers the region), ?dialogtest=1 (the export
                     dialog's rules), plus screenshot modes ?dragshot=1 / ?exportshot=1 /
                     ?dialogshot=1
web/index.html       phone-first chrome mirroring the Android layout
web/app.js           browser bundle (esbuild 0.28, android-arm64)
```

Run the probe in a browser:

```bash
cd ~/feasibility-probe/web && python3 -m http.server 8765
# then open http://127.0.0.1:8765/            interactive
# or    http://127.0.0.1:8765/?autotest=1    self-check
```

Headless verification, exactly as performed:

```bash
CHROME=$PREFIX/lib/chromium/chrome
$CHROME --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --virtual-time-budget=90000 --window-size=412,860 --hide-scrollbars \
  --screenshot=$HOME/shot/probe.png \
  --dump-dom "http://127.0.0.1:8765/index.html?autotest=1"
```

Two environment notes for this device: `headless_shell` crashes here (SIGTRAP) — use
`$PREFIX/lib/chromium/chrome --headless=new`. And `file://` URLs break, because ES modules are
blocked by CORS on a `null` origin, so the page must be served over HTTP.
