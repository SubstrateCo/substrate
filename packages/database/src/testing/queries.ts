import { discardEffects, testDatabase } from "./database/connection";
import { drizzle } from "drizzle-orm/postgres-js";

const outboxInsert = /^\s*insert into "realtime_outbox"/i;

function sqlTokens(query: string) {
  return (
    query.match(
      /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|[a-z_][a-z_0-9$]*|[().]/gi,
    ) ?? []
  ).filter((token) => !token.startsWith("'") && !token.startsWith("--") && !token.startsWith("/*"));
}

export function queryWrites(query: string) {
  return sqlTokens(query).filter((token) => /^(insert|update|delete|merge)$/i.test(token));
}

/** The outer SELECT's source, not a table mentioned by a nested authorization probe. */
export function selectsFrom(query: string, table: string) {
  const tokens = sqlTokens(query);
  if (tokens[0]?.toLowerCase() !== "select") return false;
  let depth = 0;
  for (const [index, token] of tokens.entries()) {
    if (token === "(") depth++;
    else if (token === ")") depth--;
    else if (depth === 0 && token.toLowerCase() === "from") {
      const source = tokens[index + 2] === "." ? tokens[index + 3] : tokens[index + 1];
      return source === `"${table}"` || source === table;
    }
  }
  return false;
}

export function recordQueries(onQuery?: (query: string) => void) {
  const queries: string[] = [];
  const parameters: unknown[][] = [];
  const db = discardEffects(
    drizzle(testDatabase.$client, {
      logger: {
        logQuery: (query, params) => {
          if (outboxInsert.test(query)) return;
          queries.push(query);
          parameters.push(params);
          onQuery?.(query);
        },
      },
    }),
  );
  return { db, queries, parameters };
}

export function pageStatement(recorded: ReturnType<typeof recordQueries>, table: string) {
  const index = recorded.queries.findIndex(
    (query) =>
      query.includes("order by") &&
      (query.includes(`from "${table}"`) || selectsFrom(query, table)),
  );
  if (index < 0) throw new Error(`No recorded page query reads ${table}.`);
  return { query: recorded.queries[index]!, parameters: recorded.parameters[index]! };
}
