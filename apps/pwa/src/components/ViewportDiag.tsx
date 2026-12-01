import { useEffect, useState } from "react";

/**
 * An on-screen readout of the numbers that decide whether a full-height screen
 * fits: the layout viewport, the visual viewport, the safe-area insets, the
 * units, and — on the collage maker — where the frame and its footer actually
 * landed.
 *
 * It exists because a phone has no console and the failing case cannot be
 * reproduced on the build machine: an installed app and an ordinary browser tab
 * report different viewports for the same screen, and a screenshot of this panel
 * settles which one is in play. Enable with `?diag=1` on any portal URL; it
 * renders nothing otherwise.
 */

interface Reading {
  /** Layout viewport, in CSS px. */
  inner: string;
  /** What the user can actually see, per `visualViewport`. */
  visual: string;
  docEl: number;
  scrollY: number;
  screen: string;
  dpr: number;
  insets: string;
  units: string;
  frame: string;
  footer: string;
}

const EMPTY: Reading = {
  inner: "…",
  visual: "…",
  docEl: 0,
  scrollY: 0,
  screen: "…",
  dpr: 0,
  insets: "…",
  units: "…",
  frame: "—",
  footer: "—",
};

/** Read `env(safe-area-inset-*)` the only way CSS exposes it: through a probe box. */
function measureInsets(): string {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);";
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const value = `t${Math.round(Number.parseFloat(style.paddingTop)) || 0} r${
    Math.round(Number.parseFloat(style.paddingRight)) || 0
  } b${Math.round(Number.parseFloat(style.paddingBottom)) || 0} l${
    Math.round(Number.parseFloat(style.paddingLeft)) || 0
  }`;
  probe.remove();
  return value;
}

/** `100dvh`, `100svh` and `100lvh` in pixels, by measuring three probe boxes. */
function measureUnits(): string {
  const read = (unit: string): number => {
    const probe = document.createElement("div");
    probe.style.cssText = `position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:100${unit};`;
    document.body.append(probe);
    const height = Math.round(probe.getBoundingClientRect().height);
    probe.remove();
    return height;
  };
  return `dvh${read("dvh")} svh${read("svh")} lvh${read("lvh")}`;
}

function read(): Reading {
  const viewport = window.visualViewport;
  const frame = document.querySelector<HTMLIFrameElement>("iframe.collage-frame");
  let footer = "—";
  if (frame) {
    const doc = frame.contentDocument;
    const element = doc?.querySelector("footer");
    if (element) {
      // Both edges translated into page coordinates, so they can be compared with `visual`.
      const frameTop = frame.getBoundingClientRect().top;
      const box = element.getBoundingClientRect();
      footer = `top${Math.round(frameTop + box.top)} bottom${Math.round(frameTop + box.bottom)}`;
    }
  }
  return {
    inner: `${Math.round(window.innerWidth)}x${Math.round(window.innerHeight)}`,
    visual: viewport
      ? `${Math.round(viewport.width)}x${Math.round(viewport.height)} off${Math.round(viewport.offsetTop)}`
      : "none",
    docEl: document.documentElement.clientHeight,
    scrollY: Math.round(window.scrollY),
    screen: `${window.screen.width}x${window.screen.height} avail${window.screen.availHeight}`,
    dpr: window.devicePixelRatio,
    insets: measureInsets(),
    units: measureUnits(),
    frame: frame
      ? `top${Math.round(frame.getBoundingClientRect().top)} h${Math.round(frame.getBoundingClientRect().height)}`
      : "—",
    footer,
  };
}

export function ViewportDiag() {
  const enabled =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("diag") === "1";
  const [reading, setReading] = useState<Reading>(EMPTY);

  useEffect(() => {
    if (!enabled) return;
    const update = () => setReading(read());
    update();
    const timer = window.setInterval(update, 700);
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [enabled]);

  if (!enabled) return null;

  const lines = [
    `inner    ${reading.inner}`,
    `visual   ${reading.visual}`,
    `docEl    ${reading.docEl}`,
    `scrollY  ${reading.scrollY}`,
    `screen   ${reading.screen}`,
    `dpr      ${reading.dpr}`,
    `insets   ${reading.insets}`,
    `units    ${reading.units}`,
    `frame    ${reading.frame}`,
    `footer   ${reading.footer}`,
  ];

  return (
    <pre
      aria-hidden="true"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 9999,
        margin: 0,
        padding: "6px 8px",
        font: "10px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace",
        color: "#d6f5e3",
        background: "rgba(4, 6, 10, 0.92)",
        pointerEvents: "none",
        whiteSpace: "pre-wrap",
      }}
    >
      {lines.join("\n")}
    </pre>
  );
}
