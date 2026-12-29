import React, { useSyncExternalStore } from "react";
import { isWaking, subscribeWaking } from "../../api/creditCards";

/** Explains a long wait while the sleeping backend starts up. */
const WakingNote = ({ show }) => {
  const waking = useSyncExternalStore(subscribeWaking, isWaking);
  if (!show || !waking) return null;
  return (
    <p
      role="status"
      className="anim-fade mt-3 flex items-center gap-2 rounded-xl border border-amber/25 bg-amber/10 px-3 py-2 text-[12px] text-amber"
    >
      <span className="live-dot shrink-0" />
      The server was asleep and is waking up. This can take a minute or two — keep this open.
    </p>
  );
};

export default WakingNote;
