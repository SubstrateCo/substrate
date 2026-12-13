import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { DecisionActionTarget } from "./decision-actions-context";

/** The dock keeps actions visible while long decision details scroll. */
export function DecisionActions({ children }: { children: ReactNode }) {
  const target = useContext(DecisionActionTarget);
  return target ? createPortal(children, target) : children;
}
