import type {
  ExternalWebhookTestResult,
  SetExternalWebhookInput,
} from "@substrate/contracts/external-assistants";
import { ValidationError } from "@substrate/database";
import type { WakeChannelRepositories } from "@substrate/database/external-assistants";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import type { SecretBox } from "../../shared/secret-box";
import { serviceResult } from "../../shared/service-result";
import { testStatusOf, wakeOutcomeOf, wakeTestRequest } from "./wake/request";
import { unusableWakeUrl, type SendWake } from "./wake/sender";

/** The webhook belongs to the signed-in owner in the active workspace. */
type Owner = Pick<WorkspaceScope, "userId" | "organizationId">;

/**
 * The owner's webhook for instant wakes. The sender key is write-only: it is sealed before it
 * reaches the database, opened only to send, and no result ever carries it or the URL.
 */
export function createExternalWebhookService(deps: {
  publish: CommittedPublisher;
  channels: WakeChannelRepositories;
  box: SecretBox;
  send: SendWake;
  /** Checks a URL as the sender will: public HTTPS. Tests replace the DNS answer. */
  unusableUrl?: (url: string) => Promise<string | null>;
  apiURL: string;
}) {
  const mutate = committedMutation(deps.publish);
  const own = (scope: Owner) => deps.channels(scope.userId, scope.organizationId);
  const unusable = deps.unusableUrl ?? ((url: string) => unusableWakeUrl(url));
  return {
    set(this: void, scope: Owner, input: SetExternalWebhookInput) {
      return serviceResult(async () => {
        const problem = await unusable(input.url);
        if (problem) throw new ValidationError(problem);
        const secretCiphertext = await deps.box.seal(input.key.trim());
        return deps.publish(
          await own(scope).setWebhook(input.id, { url: input.url, secretCiphertext }),
        );
      });
    },
    remove(this: void, scope: Owner, id: string) {
      return mutate(() => own(scope).removeWebhook(id));
    },
    /**
     * Sends one test wake now and records its outcome as a wake's, so the settings show it. The
     * test names no inbox item: the routine runs once and finds nothing new.
     */
    test(this: void, scope: Owner, id: string) {
      return serviceResult(async (): Promise<ExternalWebhookTestResult> => {
        const channels = own(scope);
        const target = await channels.webhookTarget(id);
        const request = wakeTestRequest(
          target,
          await deps.box.open(target.secretCiphertext),
          deps.apiURL,
        );
        let httpStatus: number | null = null;
        try {
          httpStatus = await deps.send(request);
        } catch {
          // Unreachable: shown as a failure.
        }
        const outcome = testStatusOf(httpStatus === null ? "retry" : wakeOutcomeOf(httpStatus));
        await deps.publish(await channels.recordTest(target.id, outcome));
        return { outcome, httpStatus };
      });
    },
  };
}

export type ExternalWebhookService = ReturnType<typeof createExternalWebhookService>;
