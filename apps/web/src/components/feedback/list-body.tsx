import type { ReactNode } from "react";

import type { ListPhase } from "@/lib/resource-state";

export function ListBody<T>({
  phase,
  loading,
  error,
  empty,
  children,
}: {
  phase: ListPhase<T>;
  loading: ReactNode;
  error: ReactNode;
  empty: ReactNode;
  children: (items: T[]) => ReactNode;
}) {
  if (phase.status === "loading") return loading;
  if (phase.status === "error") return error;
  if (phase.status === "empty") return empty;
  // A failed refresh over shown items is the query's `refreshError` toast, so stale items render
  // like ready ones and nothing is inserted above them.
  return children(phase.items);
}
