import { searchDocument, trigramKey } from "./indexing";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

// Case-insensitive substring match for short fields such as names and titles. Three or more
// characters can use the trigram index on lower(column); shorter queries scan.
export function containsText(column: SQLWrapper, query: string) {
  if (query.length < 3) return sql`strpos(${trigramKey(column)}, lower(${query})) > 0`;
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  return sql`${trigramKey(column)} LIKE lower(${pattern})`;
}

/** 0 for an exact match, 1 for a prefix, 2 for a word prefix and 3 for any other match. */
export function matchRank(column: SQLWrapper, query: string) {
  const key = trigramKey(column);
  return sql<number>`(CASE WHEN ${key} = lower(${query}) THEN 0
    WHEN starts_with(${key}, lower(${query})) THEN 1
    WHEN strpos(' ' || ${key}, ' ' || lower(${query})) > 0 THEN 2
    ELSE 3 END)`;
}

export function wordPrefixQuery(query: string) {
  return sql`(
    SELECT string_agg('''' || replace(replace(lexeme, '\\', '\\\\'), '''', '''''') || ''':*', ' & ')::tsquery
    FROM (
      SELECT lexeme FROM unnest(${searchDocument(sql`${query}::text`)}) ORDER BY positions[1] LIMIT 16
    ) AS query_words
  )`;
}

export function matchesWords(document: SQL, words: SQL) {
  return sql`${document} @@ ${words}`;
}
