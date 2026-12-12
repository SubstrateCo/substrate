import type { CacheDomain } from "@substrate/contracts/workspace-cache";

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const workspaceResponses = sqliteTable(
  "workspace_responses",
  {
    key: text("key").primaryKey(),
    organizationId: text("organization_id").notNull(),
    domain: text("domain").$type<CacheDomain>().notNull(),
    etag: text("etag").notNull(),
    body: text("body").notNull(),
    digest: text("digest").notNull(),
    bytes: integer("bytes").notNull(),
    expiresAt: integer("expires_at").notNull(),
    accessed: integer("accessed").notNull(),
  },
  (table) => [
    index("workspace_responses_org_lru").on(table.organizationId, table.accessed),
    index("workspace_responses_lru").on(table.accessed),
    index("workspace_responses_expiry").on(table.expiresAt),
  ],
);
