import { sql, type Column, type SQL } from "drizzle-orm";

function stateLiteral(state: string): SQL {
  if (!/^[a-z_]+$/.test(state)) throw new Error(`Invalid state literal: ${state}`);
  return sql.raw(`'${state}'`);
}

/**
 * Matches a finite-state column against static SQL literals rather than bind parameters so
 * PostgreSQL's generic query plans can prove partial-index predicates and use MCV statistics.
 */
export function inStates(column: Column, states: readonly string[]): SQL {
  if (states.length === 1) return sql`${column} = ${stateLiteral(states[0]!)}`;
  return sql`${column} IN (${sql.join(states.map(stateLiteral), sql`, `)})`;
}
