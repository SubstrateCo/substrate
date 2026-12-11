import { useEffect, useEffectEvent, useRef } from "react";

/**
 * Defers disposal to a microtask. The generation fence keeps the resource alive during
 * StrictMode's setup-cleanup-setup replay.
 */
export function useDisposeOnUnmount<T>(resource: T, dispose: (resource: T) => void) {
  const generation = useRef(0);
  const onDispose = useEffectEvent(dispose);
  useEffect(() => {
    const current = ++generation.current;
    return () =>
      queueMicrotask(() => {
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- This is a lifecycle counter, not a DOM ref; the latest generation detects an effect replay.
        if (generation.current === current) onDispose(resource);
      });
  }, [resource]);
}
