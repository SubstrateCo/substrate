import { useEffect, useEffectEvent, useRef } from "react";

/**
 * Runs `dispose` once the component unmounts. A development StrictMode replay runs cleanup and
 * setup back to back; the deferred generation check keeps the resource alive in that case.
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
