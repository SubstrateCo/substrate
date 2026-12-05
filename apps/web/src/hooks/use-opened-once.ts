import { useState } from "react";

/**
 * Whether an overlay has opened yet. Mount its closed content only once this is true, so overlays
 * that never open, as in long lists, cost nothing. The content then stays mounted, so closing
 * still animates. `open` is the controlled state, when the caller owns it.
 */
export function useOpenedOnce(open = false) {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  const onOpenChange = (next: boolean) => {
    if (next) setOpened(true);
  };
  return [opened || open, onOpenChange] as const;
}
