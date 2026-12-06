import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { HarnessUpdater } from "@/components/agents/install/harness-updater";
import { HarnessAvailability } from "@/components/agents/model-picker/harness-availability";
import { HarnessAccount } from "@/components/agents/sign-in/harness-account";

/**
 * The chosen harness on this desktop: its version, how to install or update it, and the account
 * it runs with.
 */
export function HarnessSetup({ harness, agentId }: { harness: HarnessKind; agentId?: string }) {
  return (
    <HarnessUpdater>
      {(update) => (
        <div className="grid min-w-0 gap-3">
          <HarnessAccount agentId={agentId} harness={harness}>
            {() => <HarnessAvailability harness={harness} onUpdate={update} />}
          </HarnessAccount>
        </div>
      )}
    </HarnessUpdater>
  );
}
