import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type ISql } from "postgres";

/** Seconds an idle read-only connection stays open: agent read calls are bursty and rare. */
const readOnlyIdleSeconds = 60;

/**
 * `readOnly`: every connection starts with `default_transaction_read_only`, so a statement that
 * writes fails, also outside a transaction, at no cost per statement. Its idle connections close
 * after `readOnlyIdleSeconds`; the main pool keeps its connections.
 *
 * Every connection starts with `jit = off` (PostgreSQL 19's default for OLTP workloads) so planner
 * cost overestimates on large expression trees cannot trigger multi-second LLVM compilations on
 * short application reads.
 */
export function createDatabase(options: {
  connectionString: string;
  maxConnections?: number;
  readOnly?: boolean;
}) {
  const client = postgres(options.connectionString, {
    max: options.maxConnections ?? 10,
    connection: options.readOnly
      ? { TimeZone: "UTC", jit: "off", default_transaction_read_only: true }
      : { TimeZone: "UTC", jit: "off" },
    idle_timeout: options.readOnly ? readOnlyIdleSeconds : 0,
  });
  return {
    db: drizzle(preparingQueries(client, preparationPolicy())),
    close: () => client.end(),
  };
}

/**
 * Postgres keeps about 60 to 130 bytes per character of a prepared statement's text (its parse tree
 * and, once chosen, its generic plan), so this caps the cache at about 64 MB on each connection.
 */
const preparedCharacterBudget = 500_000;
const onceSeenLimit = 10_000;

/**
 * Decides which query texts are sent as named prepared statements. Our generated queries are large,
 * and Postgres spends more time planning them than running them; a prepared statement is parsed
 * once per connection and can reuse its plan. A text is prepared from its second run, so one-off
 * texts are not cached, until the prepared texts reach the character budget. Prepared texts are
 * never dropped, so a connection can only ever hold these texts, and its memory stays bounded.
 */
export function preparationPolicy(budget = preparedCharacterBudget) {
  const prepared = new Set<string>();
  const seenOnce = new Set<number | bigint>();
  let characters = 0;
  return (query: string) => {
    if (prepared.has(query)) return true;
    const key = Bun.hash(query);
    if (!seenOnce.has(key)) {
      if (seenOnce.size >= onceSeenLimit) seenOnce.clear();
      seenOnce.add(key);
      return false;
    }
    if (characters + query.length > budget) return false;
    seenOnce.delete(key);
    prepared.add(query);
    characters += query.length;
    return true;
  };
}

/**
 * Drizzle asks for `prepare: false` unless a query has a name, so this client applies the policy
 * instead, also inside transactions and savepoints. A query without parameters, such as a migration
 * or a multi-statement script, still uses the simple protocol.
 */
function preparingQueries<T extends ISql>(sql: T, prepare: (query: string) => boolean): T {
  return new Proxy(sql, {
    get(target, key) {
      if (key === "unsafe") return preparedUnsafe(target, prepare);
      // oxlint-disable-next-line deslop/no-reflect-get -- every other member is the driver's own.
      const member: unknown = Reflect.get(target, key);
      if (key !== "begin" && key !== "savepoint") return member;
      return <R>(...args: unknown[]) => {
        // SAFETY: `begin` and `savepoint` take an optional mode or name, then the callback, last.
        const open = member as (...args: unknown[]) => Promise<R>;
        // SAFETY: see above; the callback's result is the transaction's result.
        const transaction = args.pop() as (scoped: ISql) => R;
        return open.call(target, ...args, (scoped: ISql) =>
          transaction(preparingQueries(scoped, prepare)),
        );
      };
    },
  });
}

function preparedUnsafe(sql: ISql, prepare: (query: string) => boolean): ISql["unsafe"] {
  return (
    query: string,
    parameters?: postgres.ParameterOrJSON<never>[] | postgres.UnsafeQueryOptions,
    options?: postgres.UnsafeQueryOptions,
  ) => {
    if (Array.isArray(parameters))
      return sql.unsafe(query, parameters, {
        ...options,
        prepare: parameters.length > 0 && prepare(query),
      });
    // The driver reads `unsafe(query, options)` from the number of arguments.
    return parameters ? sql.unsafe(query, parameters) : sql.unsafe(query, undefined, options);
  };
}
