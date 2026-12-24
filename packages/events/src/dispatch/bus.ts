/**
 * An awaited, process-local dispatcher. Handlers run in registration order and errors propagate
 * to the emitter. It does not store events or provide delivery across processes.
 */
export function createEventBus<Events extends object>() {
  const handlers: { [K in keyof Events]?: Set<(event: Events[K]) => Promise<void>> } =
    Object.create(null);

  return {
    on<K extends keyof Events>(type: K, handler: (event: Events[K]) => Promise<void>) {
      const listeners = (handlers[type] ??= new Set());
      // Separate subscriptions for the same callback can be disposed independently.
      const listener = (event: Events[K]) => handler(event);
      listeners.add(listener);
      return () => {
        if (listeners.delete(listener) && !listeners.size) delete handlers[type];
      };
    },
    async emit(...[type, event]: EventArgs<Events>) {
      // Snapshot the listeners so registration changes do not alter an in-flight dispatch.
      const listeners = handlers[type];
      if (listeners) for (const handler of Array.from(listeners)) await handler(event);
    },
  };
}
/** Keep the name paired with its payload even when callers handle several event types. */
export type EventArgs<Events extends object> = {
  [K in keyof Events]-?: [type: K, event: Events[K]];
}[keyof Events];
