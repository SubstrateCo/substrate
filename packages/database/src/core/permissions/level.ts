import { permissionLevels } from "@substrate/contracts/access/levels";

import { pgEnum } from "drizzle-orm/pg-core";

export const permissionLevel = pgEnum("permission_level", permissionLevels);
