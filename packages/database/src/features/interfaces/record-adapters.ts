import { searchDocument } from "../../core/search/indexing";
import { matchesWords } from "../../core/search/matching";
import type { RecordAdapters } from "../context/records/adapter";
import { interfaces } from "./schema";
import { sql } from "drizzle-orm";

export const interfaceRecordAdapters = {
  interface: {
    structure: [],
    contentSearch: ({ organizationId, entityId }, { words }) =>
      sql`EXISTS (SELECT 1 FROM ${interfaces}
        WHERE ${interfaces.organizationId} = ${organizationId}
          AND ${interfaces.entityId} = ${entityId}
          AND ${matchesWords(searchDocument(interfaces.description), words)})`,
  },
} as const satisfies Partial<RecordAdapters>;
