import type { ReactNode } from "react";

import { QuickReactions, useQuickReactionSlots } from "./quick-reactions";

export function QuickReactionProvider({ children }: { children: ReactNode }) {
  const reactions = useQuickReactionSlots().filter((emoji) => emoji !== undefined);
  return <QuickReactions value={reactions}>{children}</QuickReactions>;
}
