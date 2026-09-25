/**
 * The Velolead mark — a message bubble with speed lines already leaving it.
 *
 * Same geometry as src/app/icon.svg, which is the browser-tab favicon. They are
 * drawn twice rather than shared because the favicon must be a standalone file
 * Next.js can serve directly, but if you change one, change the other: the tab
 * icon and the header sit in the reader's eye at the same moment.
 *
 * Colour comes from `currentColor`, so the caller sets it with a text class and
 * the mark follows the theme instead of pinning a hex of its own — which is how
 * the favicon stayed teal for a whole release after the brand went violet.
 *
 * The bars inside the bubble are real holes, not white fill, so they show
 * whatever is behind the mark and work on light and dark backgrounds alike.
 */
export function LogoMark({ className = "w-6 h-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="currentColor" aria-hidden focusable="false">
      <defs>
        {/* id is namespaced: a bare "bars" would collide with the favicon's mask
            if both ever render in one document. */}
        <mask id="velolead-mark-bars">
          <rect width="64" height="64" fill="#fff" />
          <rect x="29" y="17" width="22" height="6" rx="3" fill="#000" />
          <rect x="29" y="27" width="22" height="6" rx="3" fill="#000" />
          <rect x="29" y="37" width="14" height="6" rx="3" fill="#000" />
        </mask>
      </defs>

      {/* Speed lines: the reply is already on its way out. */}
      <rect x="2" y="17" width="15" height="6" rx="3" />
      <rect x="6" y="27" width="11" height="6" rx="3" />
      <rect x="2" y="37" width="15" height="6" rx="3" />

      {/* Bubble + tail, with the message bars knocked out of it. */}
      <g mask="url(#velolead-mark-bars)">
        <rect x="20" y="8" width="40" height="40" rx="14" />
        <path d="M42 46h10v14z" />
      </g>
    </svg>
  );
}
