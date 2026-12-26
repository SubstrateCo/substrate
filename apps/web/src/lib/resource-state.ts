import { isAccessFailure } from "@/api/access-failure";

export type ResourceState<T> =
  | { status: "loading"; data: undefined; error: null }
  | { status: "unavailable" | "error"; data: undefined; error: Error }
  | { status: "stale"; data: T; error: Error }
  | { status: "ready"; data: T; error: null };
export type ResourceStatus = ResourceState<unknown>["status"];

export function resourceState<T>(query: {
  data: T | undefined;
  error?: Error | null;
  isPending?: boolean;
}): ResourceState<T> {
  const error = query.error ?? null;
  if (error && isAccessFailure(error)) return { status: "unavailable", data: undefined, error };
  if (error) {
    if (query.data === undefined) return { status: "error", data: undefined, error };
    return { status: "stale", data: query.data, error };
  }
  if (query.data === undefined) return { status: "loading", data: undefined, error };
  return { status: "ready", data: query.data, error };
}

export type ListPhase<T> =
  | { status: "loading" }
  | { status: "error"; error: Error }
  | { status: "empty" }
  | { status: "ready"; items: T[] }
  | { status: "stale"; items: T[]; error: Error };

export function listPhase<T>({
  items,
  loading = false,
  error,
}: {
  items: T[] | undefined;
  loading?: boolean;
  error?: Error | null;
}): ListPhase<T> {
  if (error && isAccessFailure(error)) return { status: "error", error };
  if (items?.length) return error ? { status: "stale", items, error } : { status: "ready", items };
  if (error) return { status: "error", error };
  if (loading || !items) return { status: "loading" };
  return { status: "empty" };
}
