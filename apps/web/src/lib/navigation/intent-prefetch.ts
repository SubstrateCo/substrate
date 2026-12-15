import type { QueryExecuteOptions, QueryClient, QueryKey } from "@tanstack/react-query";

const dwellMs = 120;
const requestTimeoutMs = 5_000;
const maxRequests = 2;

export type NavigationIntent = {
  organizationId: string;
  kind:
    | "conversation"
    | "project"
    | "task"
    | "contact"
    | "company"
    | "deal"
    | "record"
    | "calendar_event"
    | "contact_interaction";
  id: string;
  enabled?: boolean;
};

type Request = {
  users: Set<symbol>;
  adopted: boolean;
  cancel: () => void;
  settled: Promise<boolean>;
};

/** A shared budget per session cache, not a separate budget for every sidebar row. */
export function createIntentPrefetch(client: QueryClient) {
  const requests = new Map<string, Request>();

  return function intent<T, TKey extends QueryKey>(
    options: QueryExecuteOptions<T, Error, T, T, TKey>,
  ) {
    const token = Symbol();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release: (() => void) | undefined;
    let committed = false;
    let completion: ReturnType<typeof Promise.withResolvers<boolean>> | undefined;

    function stop() {
      clearTimeout(timer);
      timer = undefined;
      release?.();
      release = undefined;
      completion?.resolve(false);
    }

    async function start(): Promise<boolean> {
      timer = undefined;
      const defaulted = client.defaultQueryOptions(options);
      const key = defaulted.queryHash;
      const shared = requests.get(key);
      if (shared) {
        shared.users.add(token);
        release = () => {
          if (committed) shared.adopted = true;
          shared.users.delete(token);
          if (!committed && !shared.users.size) shared.cancel();
        };
        return shared.settled;
      }
      const query = client.getQueryCache().get<T, Error, T, TKey>(key);
      // Never take ownership of a foreground read, or refresh a warm view just for intent.
      if (query?.state.fetchStatus !== "idle" && query?.promise)
        return query.promise.then(
          () => true,
          () => false,
        );
      if (query) {
        const staleTime =
          // oxlint-disable-next-line deslop/no-runtime-typeof -- TanStack defines staleTime as a value or a query-dependent callback.
          typeof defaulted.staleTime === "function"
            ? defaulted.staleTime(query)
            : defaulted.staleTime;
        if (!query.isStaleByTime(staleTime)) return true;
        if (query.getObserversCount()) return false;
      }
      if (requests.size >= maxRequests) return false;

      const settled = Promise.withResolvers<boolean>();
      const request: Request = {
        users: new Set([token]),
        adopted: false,
        settled: settled.promise,
        cancel: () => {
          // Navigation can adopt the same query before mouseleave or unmount runs.
          if (requests.get(key) !== request || request.adopted) return;
          const current = client.getQueryCache().get(key);
          const ownsFetch = current === ownedQuery && current?.promise === ownedPromise;
          if (ownsFetch && current && !current.getObserversCount()) {
            void client.cancelQueries({ queryKey: options.queryKey, exact: true });
          }
        },
      };
      requests.set(key, request);
      release = () => {
        if (committed) request.adopted = true;
        request.users.delete(token);
        if (!committed && !request.users.size) request.cancel();
      };
      const timeout = setTimeout(request.cancel, requestTimeoutMs);
      const operation = client.query(options);
      const ownedQuery = client.getQueryCache().get(key);
      const ownedPromise = ownedQuery?.promise;
      void operation
        .then(
          () => settled.resolve(true),
          () => settled.resolve(false),
        )
        .finally(() => {
          clearTimeout(timeout);
          if (requests.get(key) === request) requests.delete(key);
        });
      return settled.promise;
    }

    function enter(delay: number) {
      if (timer === undefined && !release) {
        committed = false;
        const next = Promise.withResolvers<boolean>();
        completion = next;
        timer = setTimeout(() => void start().then(next.resolve, () => next.resolve(false)), delay);
      }
      return completion!.promise;
    }

    return {
      enter: () => {
        void enter(dwellMs);
      },
      whenSettled: () => completion?.promise ?? Promise.resolve(false),
      /** Continue an already sustained intent without a second dwell. The same budget applies. */
      continue: () => enter(0),
      leave: stop,
      /** A click transfers ownership to navigation, including before its observer mounts. */
      commit() {
        committed = true;
        stop();
      },
      dispose: stop,
    };
  };
}

const clients = new WeakMap<QueryClient, ReturnType<typeof createIntentPrefetch>>();

export function navigationPrefetch(client: QueryClient) {
  let prefetch = clients.get(client);
  if (!prefetch) {
    prefetch = createIntentPrefetch(client);
    clients.set(client, prefetch);
  }
  return prefetch;
}
