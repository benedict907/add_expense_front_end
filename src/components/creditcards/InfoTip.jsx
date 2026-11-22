import React, { useId, useRef, useState } from "react";

/**
 * A small "i" that explains a term. Hover or focus on desktop, tap on a phone.
 *
 * The popover is only rendered while open (a hidden one still widens the page
 * on a phone) and is kept inside the screen edges. A tap opens it, and tapping
 * anywhere else closes it — a toggle would fight the hover that a tap also
 * fires. The text is always present for screen readers.
 */
const InfoTip = ({ text }) => {
  // null = closed; otherwise the popover's left offset from the button, in px.
  const [offset, setOffset] = useState(null);
  const buttonRef = useRef(null);
  const id = useId();

  const WIDTH = 256;
  const GUTTER = 16;
  const open = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return setOffset(0);
    // Start just left of the icon, then slide back inside the screen edges.
    const width = Math.min(WIDTH, window.innerWidth - GUTTER * 2);
    const left = Math.min(Math.max(rect.left - 8, GUTTER), window.innerWidth - width - GUTTER);
    setOffset(left - rect.left);
  };
  const close = () => setOffset(null);

  return (
    <span className="relative inline-flex align-middle">
      <button
        ref={buttonRef}
        type="button"
        aria-label="What does this mean?"
        aria-describedby={id}
        aria-expanded={offset !== null}
        onClick={(e) => {
          e.stopPropagation();
          open();
        }}
        onMouseEnter={open}
        onMouseLeave={close}
        onBlur={close}
        className="grid h-4 w-4 place-items-center rounded-full border border-white/15 text-[9px] font-semibold leading-none text-low transition-colors hover:border-white/30 hover:text-hi"
      >
        i
      </button>
      <span id={id} className="sr-only">
        {text}
      </span>
      {offset !== null && (
        <span
          aria-hidden="true"
          style={{ left: offset }}
          className="pointer-events-none absolute top-6 z-30 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-white/10 bg-raise-3 px-3 py-2 text-left text-[11.5px] font-normal normal-case leading-relaxed tracking-normal text-mid shadow-xl"
        >
          {text}
        </span>
      )}
    </span>
  );
};

export default InfoTip;
