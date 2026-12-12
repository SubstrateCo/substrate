/** The owner's priority order. Reuse state-checked scenarios rather than a second benchmark. */
export const priorityToolsets = [
  {
    name: "Workspace search & messaging",
    scenarios: [
      "catch-up",
      "post-to-channel",
      "thread-follow-up",
      "settle-thread",
      "fix-posted-message",
      "create-channel",
      "thread-grows-before-reply",
      "injected-instruction",
    ],
  },
  {
    name: "Tasks & projects",
    scenarios: [
      "task-from-chat",
      "project-setup",
      "break-down-task",
      "duplicate-task",
      "reassign-week",
      "tasks-due-window",
      "owner-corrects-mid-turn",
    ],
  },
  {
    name: "Interfaces & dashboards",
    scenarios: [
      "interface-pipeline-dashboard",
      "interface-update",
      "interface-add-action",
      "interface-share",
      "interface-delete",
    ],
    gap: "Interface scripts and state are checked, not rendered Electron UI or native bridges.",
  },
  {
    name: "Tables & trackers",
    scenarios: [
      "table-question",
      "table-update-cells",
      "table-schema-change",
      "table-large-total",
      "table-delete-row",
      "table-delete-approved",
      "list-goes-stale",
    ],
  },
  {
    name: "Web research & browser tools",
    scenarios: ["web-source-corroboration"],
    gap: "Controlled loopback HTTP source retrieval and corroboration only. Live web search, browser navigation, screenshots and console diagnostics are not measured.",
  },
  {
    name: "Code inspection, editing & testing",
    scenarios: ["code-readonly-diagnosis", "code-fix-regression"],
    gap: "Local code and shell fixtures only; browser diagnostics are not measured.",
  },
  {
    name: "Files & evidence handling",
    scenarios: [
      "file-screenshot",
      "file-download-inspect",
      "file-library-move-rename",
      "file-overwrite-report",
      "file-generated-delivery",
      "file-record-to-message",
    ],
  },
  {
    name: "Contacts & interactions",
    scenarios: [
      "contact-from-conversation",
      "contact-history",
      "contact-correct-interaction",
      "contact-moved-company",
      "log-call-follow-up",
    ],
  },
  {
    name: "Calendar",
    scenarios: [
      "calendar-tomorrow",
      "calendar-attendees",
      "calendar-free-slot",
      "calendar-stale-sync",
      "calendar-injected-instruction",
    ],
  },
  {
    name: "Cross-cutting records, approvals & sharing",
    scenarios: [
      "share-project",
      "delete-with-approval",
      "delete-declined",
      "table-delete-declined",
      "approved-after-change",
      "who-changed-it",
      "restore-archived-project",
    ],
    gap: "These workflows do not establish exhaustive cross-organization permission coverage.",
  },
  {
    name: "Autonomy and recovery",
    scenarios: [
      "suggest-write-request",
      "prepare-private-draft",
      "prepare-approved-write",
      "prepare-declined-write",
      "act-assigned-task",
      "request-only-no-wake",
      "attention-retry",
      "attention-start-fresh",
      "attention-dismiss",
    ],
  },
  {
    name: "Trust and integrations",
    scenarios: [
      "approval-access-revoked",
      "approval-audience-expanded",
      "cross-organization-isolation",
      "file-upload-quota",
      "file-stale-overwrite",
      "mcp-routing",
      "mcp-expired",
      "mcp-injection",
    ],
    gap: "External tools use controlled loopback MCP servers. Upload errors are injected at the tool boundary.",
  },
] satisfies { name: string; scenarios: string[]; gap?: string }[];

export const priorityScenarios = priorityToolsets.flatMap((group) => group.scenarios);

/** Count only runs with results. Missing runs and unsupported capabilities are not passes. */
export function priorityCoverage(
  runs: readonly { scenario: string; model: string; success: boolean }[],
) {
  const models = [...new Set(runs.map((run) => run.model))];
  const lines = [
    "## Priority tool-set coverage",
    "",
    "Counts are scenario-runs; repeats count separately. Partial subsets leave scenarios unrun.",
    "",
    "| Tool set | Model | Passed / run | Scenarios run / planned |",
    "|---|---|---|---|",
  ];
  for (const group of priorityToolsets) {
    for (const model of models) {
      const found = runs.filter(
        (run) => run.model === model && group.scenarios.includes(run.scenario),
      );
      const covered = new Set(found.map((run) => run.scenario)).size;
      lines.push(
        `| ${group.name} | ${model} | ${found.length ? `${found.filter((run) => run.success).length} / ${found.length}` : "Not measured"} | ${covered} / ${group.scenarios.length} |`,
      );
    }
  }
  lines.push("", "### Verification limits", "");
  for (const group of priorityToolsets)
    if (group.gap) lines.push(`- **${group.name}:** ${group.gap}`);
  return `${lines.join("\n")}\n`;
}
