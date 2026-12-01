import { useEffect, useRef, useState } from "react";
import { qrCode } from "../lib/qr";

/**
 * `/utilities/portal` — the portal's own address, as a link to copy and a QR code
 * to scan.
 *
 * The QR is drawn by hand (`lib/qr.ts`) rather than fetched from a QR image
 * service: a third-party URL would leak who is sharing and when to someone else's
 * logs, break offline, and fight the app's "no external assets" rule. The encoder
 * is verified module-for-module against a reference implementation, so what is
 * drawn here is a real QR and not an approximation.
 */

/** The quiet zone the standard asks for, in modules, on every side. */
const QUIET_ZONE = 4;

/** Visible size of the code, in CSS pixels. */
const MAX_SIDE = 280;

/**
 * The address to share.
 *
 * `location.origin` is the honest answer: this screen shares *whichever* copy of
 * the portal the reader is looking at, including a preview deployment, and in
 * production it is exactly https://portal-pwa.onrender.com.
 */
function portalUrl(): string {
  try {
    return `${window.location.origin}/`;
  } catch {
    return "https://portal-pwa.onrender.com/";
  }
}

/** Draw the symbol at the largest whole-module scale that fits `maxSide`. */
function drawQr(canvas: HTMLCanvasElement, text: string, maxSide: number): void {
  const { matrix, size } = qrCode(text);
  const modules = size + QUIET_ZONE * 2;
  // Whole modules only: a fraction of a module makes edges shimmer on a screen and
  // cameras read it worse.
  const scale = Math.max(1, Math.floor(maxSide / modules));
  const side = modules * scale;
  const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio ?? 1));

  canvas.style.width = `${side}px`;
  canvas.style.height = `${side}px`;
  canvas.width = Math.round(side * dpr);
  canvas.height = Math.round(side * dpr);

  const ctx = canvas.getContext("2d");
  if (ctx === null) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // White, not transparent: a dark theme behind a QR code stops most scanners.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, side, side);
  ctx.fillStyle = "#000000";
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (!matrix[row]?.[column]) continue;
      ctx.fillRect((column + QUIET_ZONE) * scale, (row + QUIET_ZONE) * scale, scale, scale);
    }
  }
}

export default function PortalLinkScreen() {
  const url = portalUrl();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawQr(canvas, url, MAX_SIDE);
  }, [url]);

  useEffect(() => {
    if (!copied && !copyFailed) return;
    const timer = window.setTimeout(() => {
      setCopied(false);
      setCopyFailed(false);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [copied, copyFailed]);

  async function copy(): Promise<void> {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // No clipboard permission (or an insecure context): say so rather than
      // showing a success message for something that did not happen.
      setCopyFailed(true);
    }
  }

  return (
    <main className="screen">
      <div className="screen-head">
        <h1 className="screen-title">Share this portal</h1>
        <span className="screen-meta">Send the link, or let someone scan it</span>
      </div>

      <div className="portal-link-card">
        <canvas
          ref={canvasRef}
          className="portal-link-qr"
          role="img"
          aria-label={`QR code for ${url}`}
        />
        <p className="portal-link-hint">Point a phone camera at the code</p>
      </div>

      <div className="portal-link-field">
        <span className="portal-link-label">Portal address</span>
        <code className="portal-link-url">{url}</code>
      </div>

      <div className="portal-link-actions">
        <button className="button button--compact button--primary" type="button" onClick={() => void copy()}>
          {copied ? "Copied ✓" : "Copy link"}
        </button>
        {canShare ? (
          <button
            className="button button--compact"
            type="button"
            onClick={() => {
              // A rejection here means the sheet was dismissed, which is not an error.
              void navigator.share({ title: "Portal", url }).catch(() => undefined);
            }}
          >
            Share…
          </button>
        ) : null}
      </div>

      {copyFailed ? (
        <p className="form-error" role="status">
          Couldn’t reach the clipboard — long-press the address above to copy it.
        </p>
      ) : null}

      <p className="board-note">
        Signing in needs a six-digit code sent to the person’s email address, so the link is safe to
        share: it grants nobody access on its own.
      </p>
    </main>
  );
}
