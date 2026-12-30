import { batchScenarios } from "./batch-suite.ts";
import { coreScenarios } from "./core.ts";
import { frontierScenarios } from "./frontier.ts";
import { priorityScenarios } from "./priority.ts";
import { areas, type Scenario } from "./scenario.ts";
import { scenarios } from "./scenarios.ts";
import { longCollaborationScenarios } from "./scenarios/collaboration-long.ts";
import { collaborationScenarios } from "./scenarios/collaboration.ts";
import { ontologyScenarios } from "./scenarios/ontology.ts";
import { stressScenarios } from "./stress.ts";

export const devScenarios = [
  "hard-task-reconcile-exceptions",
  "frontier-task-provenance-after-handoff",
  "frontier-web-conflicting-sources",
  "contact-duplicate-cleanup",
  "frontier-rotating-access",
];

const suites = new Map<string, readonly string[]>([
  ["dev", devScenarios],
  ["all", scenarios.map((entry) => entry.id)],
  ["core", coreScenarios],
  ["batch", batchScenarios],
  ["priority", priorityScenarios],
  ["stress", stressScenarios],
  ["frontier", frontierScenarios],
  [
    "collaboration",
    [
      ...collaborationScenarios.map((scenario) => scenario.id),
      ...longCollaborationScenarios.map((scenario) => scenario.id),
      "thread-reply-mid-turn",
      "owner-corrects-mid-turn",
      "automatic-thread-follow-teammate",
      "subagent-result-recovery",
      "subagent-no-double-reply",
    ],
  ],
  [
    "ontology",
    [
      "table-discover-alias-and-term",
      "table-related-reference-role",
      ...ontologyScenarios.map((entry) => entry.id),
    ],
  ],
  [
    "regression",
    ["contact-duplicate-cleanup", "contact-duplicate-ambiguous", "hard-task-reconcile-exceptions"],
  ],
  [
    "reliability",
    [
      "attention-retry",
      "attention-start-fresh",
      "subagent-result-recovery",
      "frontier-task-provenance-after-handoff",
      "investigation-logistics-alternative",
      "investigation-logistics-access-denied",
    ],
  ],
  ["holdout", ["frontier-code-untrusted-log", "frontier-revoked-access-no-hint"]],
]);

export function selectScenarios(options: {
  suite?: string;
  scenarios?: string;
  areas?: string;
  core?: boolean;
}): Scenario[] {
  if (options.core && options.suite) throw new Error("Choose either --core or --suite.");
  const name = options.core ? "core" : options.suite;
  const suite = name ? suites.get(name) : undefined;
  if (name && !suite)
    throw new Error(`Unknown suite ${name}. Known: ${[...suites.keys()].join(", ")}.`);
  const wanted = options.scenarios?.split(",").map((id) => id.trim());
  for (const id of wanted ?? [])
    if (!scenarios.some((entry) => entry.id === id)) throw new Error(`Unknown scenario ${id}.`);
  const parts = options.areas?.split(",").map((part) => part.trim());
  for (const part of parts ?? [])
    if (!areas.some((area) => area === part))
      throw new Error(`Unknown area ${part}. Known: ${areas.join(", ")}.`);
  const selected = suite ?? (wanted || parts ? undefined : devScenarios);
  const chosen = scenarios.filter(
    (entry) =>
      (!selected || selected.includes(entry.id)) &&
      (!wanted || wanted.includes(entry.id)) &&
      (!parts || (!!entry.area && parts.includes(entry.area))),
  );
  if (!chosen.length) throw new Error("No scenario matches.");
  return chosen;
}
