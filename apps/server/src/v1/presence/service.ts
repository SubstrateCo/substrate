import type { UpdatePresencePreferences } from "@substrate/contracts/presence";
import {
  readPresencePreferences,
  writePresencePreferences,
  type Database,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope-types";
import { serviceResult } from "../../shared/service-result";

export function createPresenceService(deps: { db: Database; publish: CommittedPublisher }) {
  return {
    get(scope: WorkspaceScope) {
      return serviceResult(async () => ({
        preferences: (await readPresencePreferences(deps.db, scope)).preferences,
      }));
    },
    update(scope: WorkspaceScope, input: UpdatePresencePreferences) {
      return serviceResult(async () => {
        // Only a private settings invalidation is durable. Replay reads current SQL preferences.
        const result = await deps.publish(await writePresencePreferences(deps.db, scope, input));
        return { preferences: result.preferences };
      });
    },
  };
}
export type PresenceService = ReturnType<typeof createPresenceService>;
