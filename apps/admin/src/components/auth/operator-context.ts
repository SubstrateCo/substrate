import type { OperatorIdentity } from "@substrate/contracts/operator";

import { createContext, useContext } from "react";

export const OperatorContext = createContext<OperatorIdentity | null>(null);

export function useOperator() {
  const identity = useContext(OperatorContext);
  if (!identity) throw new Error("Operator access is required.");
  return identity;
}
