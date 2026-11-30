import { entityTypes } from "@substrate/contracts/records";

import { pgEnum } from "drizzle-orm/pg-core";

// Its own module so `actors` can build its identity columns while `entities` references actors.
export const entityType = pgEnum("entity_type", entityTypes);
