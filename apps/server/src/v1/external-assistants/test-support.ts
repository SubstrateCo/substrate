import type { Database } from "@substrate/database/trusted";

import { testAuth } from "../../auth/test-auth";
import { createExternalKeyIssuer } from "./keys";

/** Creates keys through the real plugin, as the server does. */
export const testKeyIssuer = (db: Database) => createExternalKeyIssuer(testAuth(db));
