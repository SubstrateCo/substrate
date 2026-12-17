import { useEffect, useEffectEvent, useRef } from "react";

/**
 * Defers disposal to a microtask. The generation fence keeps the resource alive during
 * StrictMode's setup-cleanup-setup replay.
 */
export function useDisposeOnUnmount<T>(resource: T, dispose: (resource: T) => void) {
  const generation = useRef(0);
  const disposeIfUnmounted = useEffectEvent((value: T, current: number) => {
    if (generation.current === current) dispose(value);
  });
  useEffect(() => {
    const current = ++generation.current;
    return () => queueMicrotask(() => disposeIfUnmounted(resource, current));
  }, [resource]);
}
