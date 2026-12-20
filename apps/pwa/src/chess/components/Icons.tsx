import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Svg({ children, ...props }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export function IconTarget(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="0.9" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconPlay(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="4" width="18" height="14" rx="2" />
      <path d="M8 21h8" />
      <path d="m10 8.5 4.5 2.5-4.5 2.5z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconChart(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 19.5V4.5" />
      <path d="M4 19.5h16" />
      <path d="m7 15 4-5 3 3 4-6" />
      <circle cx="18" cy="7" r="0.9" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconSliders(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 6h7M15 6h5M4 12h2M10 12h10M4 18h10M18 18h2" />
      <circle cx="13" cy="6" r="2" />
      <circle cx="8" cy="12" r="2" />
      <circle cx="16" cy="18" r="2" />
    </Svg>
  );
}

export function IconChevronDown(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

export function IconChevronLeft(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m15 6-6 6 6 6" />
    </Svg>
  );
}

export function IconChevronRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  );
}

export function IconSkipBack(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 5v14" />
      <path d="m18 6-9 6 9 6z" />
    </Svg>
  );
}

export function IconSkipForward(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M18 5v14" />
      <path d="m6 6 9 6-9 6z" />
    </Svg>
  );
}

export function IconLightbulb(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9 18h6M10 21h4" />
      <path d="M8.2 14.7a6 6 0 1 1 7.6 0c-.9.7-1.4 1.6-1.5 2.3h-4.6c-.1-.7-.6-1.6-1.5-2.3Z" />
    </Svg>
  );
}

export function IconClock(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </Svg>
  );
}

export function IconFlame(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12.2 3.2c.4 3-2.3 4.2-2.3 7.1 0 1 .7 1.8 1.6 1.8 1.4 0 1.9-1.3 1.9-2.4 2 1.6 3.4 3.4 3.4 5.6A5.7 5.7 0 0 1 11.1 21a5.7 5.7 0 0 1-5.7-5.7c0-3.8 3.6-5.8 6.8-12.1Z" />
    </Svg>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m5 12.5 4.3 4.3L19 7" />
    </Svg>
  );
}

export function IconX(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </Svg>
  );
}

export function IconRefresh(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M20 7v5h-5" />
      <path d="M4 17v-5h5" />
      <path d="M7.2 8.1A7 7 0 0 1 19.7 12M4.3 12a7 7 0 0 0 12.5 3.9" />
    </Svg>
  );
}

export function IconDownload(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3v12" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M4 20h16" />
    </Svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
    </Svg>
  );
}

export function IconInfo(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5" />
      <circle cx="12" cy="7.8" r="0.9" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconSoundOn(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z" />
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />
    </Svg>
  );
}

export function IconSoundOff(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </Svg>
  );
}

export function IconRook(props: IconProps) {
  return (
    <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true" focusable="false" {...props}>
      <path
        fill="currentColor"
        d="M7.5 5h4v3h2.5V5h4v3H21V5h4v6h-2.2v11.8H24V26H8v-3.2h1.2V11H7V5Zm3 6v11.8H10v3.2h12v-3.2h-1.2V11h-2.5V8v3H12.5V8v3H10.5Z"
      />
    </svg>
  );
}

/** Pieces on the brand tile, drawn as one solid white mark on the gradient. */
export function BrandTile({ className = "" }: { className?: string }) {
  return (
    <span className={`brand-tile ${className}`} aria-hidden="true">
      <svg viewBox="0 0 32 32" width="24" height="24" focusable="false">
        <path
          fill="#fff9e9"
          d="M7 4h4.5v3H14V4h4v3h2.5V4H25v6.5h-2.3v11.7H25V28H7v-3.8h1.3V10.5H7V4Zm3.2 6.5v11.7h-.9V25h11.4v-3.8h-1V10.5h-2.1V8.2h-1.9v2.3h-3.4V8.2H10.2Z"
        />
      </svg>
    </span>
  );
}

export function IconBook(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 5.2c2.7-.9 5.3-.7 7.5.6 2.2-1.3 4.8-1.5 7.5-.6v12.6c-2.7-.9-5.3-.7-7.5.6-2.2-1.3-4.8-1.5-7.5-.6V5.2Z" />
      <path d="M12 5.8v12.6" />
    </Svg>
  );
}
