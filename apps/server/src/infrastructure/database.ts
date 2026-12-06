import { createDatabase } from "@substrate/database/trusted";

import { environment } from "../environment";

export function createServerDatabase() {
  return createDatabase({
    connectionString: environment.databaseURL,
    maxConnections: environment.databasePoolSize,
  });
}

/**
 * A small pool of read-only connections for audited read-only agent tools, which run without a
 * transaction (`autocommitTools`).
 */
export function createReadOnlyServerDatabase() {
  return createDatabase({
    connectionString: environment.databaseURL,
    maxConnections: Math.max(1, Math.min(4, Math.floor(environment.databasePoolSize / 4))),
    readOnly: true,
  });
}
