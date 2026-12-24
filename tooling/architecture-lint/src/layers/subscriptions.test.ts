import { layerImports } from "../rules/layers/layer-imports.ts";
import { at, fixtureModel, ruleTester } from "../test-support.ts";
import type { ArchitectureConfig } from "./config.ts";
import { readFileSync } from "node:fs";

const config: ArchitectureConfig = JSON.parse(
  readFileSync(new URL("../../../../architecture.config.json", import.meta.url), "utf8"),
);
const features = "packages/database/src/features";
const filename = at(`${features}/tasks/event-handlers.ts`);
const model = fixtureModel(config, [
  `${features}/activity/activity.ts`,
  `${features}/agent-work/subscriptions/events/activity-match.ts`,
  `${features}/agent-work/admission/admission.ts`,
  `${features}/external-assistants/inbox/subscription-items.ts`,
]);

ruleTester.run("subscription event routing", layerImports(config, model), {
  valid: [
    { filename, code: 'import { recordActivity } from "../activity/activity";' },
    {
      filename: at(`${features}/agent-work/admission/event-listeners.ts`),
      code: 'import { matchActivities } from "../subscriptions/events/activity-match";',
    },
    {
      filename: at(`${features}/agent-work/subscriptions/events/match.ts`),
      code: 'import { deliverSubscriptionEventsToInbox } from "../../../external-assistants/inbox/subscription-items";',
    },
  ],
  invalid: [
    'import { matchActivities } from "../agent-work/subscriptions/events/activity-match";',
    'import { admitEffect as wake } from "../agent-work/admission/admission";',
    'export { deliverSubscriptionEventsToInbox } from "../external-assistants/inbox/subscription-items";',
  ].map((code) => ({ filename, code, errors: [{ message: /\[P[67]\]/ }] })),
});
