import type { RunTransaction } from "../../database.ts";
import { memoryReflections } from "../../schema/index.ts";
import { and, eq } from "drizzle-orm";

export function memoryReflectionRepository(run: RunTransaction) {
  return {
    get: (organizationId: string, userAgentId: string) =>
      run((tx) =>
        tx
          .select()
          .from(memoryReflections)
          .where(
            and(
              eq(memoryReflections.organizationId, organizationId),
              eq(memoryReflections.userAgentId, userAgentId),
            ),
          )
          .get(),
      ),
    completed: (organizationId: string, userAgentId: string, through: string, now: number) =>
      run((tx) =>
        tx
          .insert(memoryReflections)
          .values({ organizationId, userAgentId, through, reflectedAt: now })
          .onConflictDoUpdate({
            target: [memoryReflections.organizationId, memoryReflections.userAgentId],
            set: { through, reflectedAt: now },
          }),
      ),
  };
}
