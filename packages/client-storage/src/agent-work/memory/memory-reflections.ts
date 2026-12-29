import type { RunTransaction } from "../../database.ts";
import { memoryReflections } from "../../schema/index.ts";
import { cacheKey } from "../cache-key.ts";
import { and, eq, sql } from "drizzle-orm";

type MemoryReflectionRow = typeof memoryReflections.$inferSelect;

export function memoryReflectionRepository(run: RunTransaction) {
  const known = new Map<string, MemoryReflectionRow | undefined>();
  return {
    invalidate: (organizationId: string, userAgentId: string) => {
      known.delete(cacheKey(organizationId, userAgentId));
    },
    get: async (organizationId: string, userAgentId: string) => {
      const entry = cacheKey(organizationId, userAgentId);
      if (known.has(entry)) return known.get(entry);
      return run(async (tx) => {
        const row = await tx
          .select()
          .from(memoryReflections)
          .where(
            and(
              eq(memoryReflections.organizationId, organizationId),
              eq(memoryReflections.userAgentId, userAgentId),
            ),
          )
          .get();
        known.set(entry, row);
        return row;
      });
    },
    completed: async (
      organizationId: string,
      userAgentId: string,
      through: string,
      now: number,
    ) => {
      const [saved] = await run((tx) =>
        tx
          .insert(memoryReflections)
          .values({ organizationId, userAgentId, through, reflectedAt: now })
          .onConflictDoUpdate({
            target: [memoryReflections.organizationId, memoryReflections.userAgentId],
            set: { through, reflectedAt: now },
            setWhere: sql`cast(${memoryReflections.through} as integer) < cast(${through} as integer)`,
          })
          .returning(),
      );
      if (!saved) return;
      // Set after the commit, so that a rolled-back write leaves the known row as it was.
      known.set(cacheKey(organizationId, userAgentId), saved);
    },
  };
}
