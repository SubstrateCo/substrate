import type { OwnedInsertsOptions } from "./rules/owned-inserts.ts";
import type { OxlintConfig } from "oxlint";

const ownedTables: OwnedInsertsOptions = {
  tables: {
    agentSubscriptions: {
      files: ["packages/database/src/features/agent-work/subscriptions/creation.ts"],
      use: "`createSubscription()` or the automatic follow and responsibility helpers",
    },
    agentWorkItems: {
      files: ["packages/database/src/features/agent-work/queue/items.ts"],
      use: "`admit()` in features/agent-work/admission/admission.ts after matching application events",
    },
    messagingMessages: {
      files: [
        "packages/database/src/features/messaging/messages/messages.ts",
        // System call notices do not represent authored messages.
        "packages/database/src/features/meetings/repository.ts",
      ],
      use: "the messaging service, which emits `message.created`",
    },
    inbox: {
      files: ["packages/client-storage/src/agent-work/enqueue.ts"],
      use: "`enqueue()` in packages/client-storage/src/agent-work/enqueue.ts, which takes the lane from the trigger registry",
    },
    agentWakes: {
      files: ["packages/database/src/features/agent-work/wakes/admission.ts"],
      use: "`admit()` in packages/database/src/features/agent-work/wakes/admission.ts, which applies `decideAdmission`",
    },
    entities: {
      files: [
        "packages/database/src/core/repository-context.ts",
        "packages/database/src/core/actors/provisioning/provisioning.ts",
        "packages/database/src/features/calendar/sync.ts",
      ],
      use: "`ctx.createEntity()` or `ctx.createChildEntity()` in packages/database/src/core/repository-context.ts",
    },
    entityGrants: {
      files: [
        "packages/database/src/core/repository-context.ts",
        "packages/database/src/core/actors/provisioning/provisioning.ts",
        "packages/database/src/core/permissions/repository.ts",
        "packages/database/src/features/files/library/library.ts",
        "packages/database/src/features/messaging/conversations/members.ts",
      ],
      use: "`changePermission()` in packages/database/src/core/permissions/repository.ts or `ctx.createEntity()`",
    },
    entityLinks: {
      files: [
        "packages/database/src/core/links/repository.ts",
        "packages/database/src/features/tasks/links.ts",
      ],
      use: "`linkRepository(ctx)` or `recordCreatedFrom()` in packages/database/src/core/links/repository.ts",
    },
    messageEntityReferences: {
      files: [
        "packages/database/src/features/context/source.ts",
        "packages/database/src/features/context/service.ts",
        "packages/database/src/features/context/message-references/message-effects.ts",
        "packages/database/src/features/messaging/discussion-target.ts",
      ],
      use: "`recordSource()`, `recordSources()`, `recordAssociation()` in features/context/source.ts, or `attachReference()` in features/context/service.ts",
    },
    entityActivity: {
      files: ["packages/database/src/features/activity/activity.ts"],
      use: "`recordActivity()` or `recordActivities()` in packages/database/src/features/activity/activity.ts",
    },
  },
};

const TESTS = ["**/*.test.ts", "**/test-support.ts", "**/testing/**"];

export const architectureConfig = {
  jsPlugins: [{ name: "architecture", specifier: "./tooling/architecture-lint/src/index.ts" }],
  rules: {
    "architecture/layer-imports": "error",
    "architecture/layer-syntax": "error",
  },
  overrides: [
    {
      files: ["**/*.{test,spec,tear,sandbox}.{ts,tsx}"],
      rules: {
        "architecture/no-trivial-assertions": "error",
        "architecture/schema-only-test":
          process.env.REVIEW_TEST_ASSERTIONS === "1" ? "warn" : "off",
      },
    },
    {
      files: ["packages/database/src/**", "packages/client-storage/src/**"],
      rules: {
        "architecture/machine-transitions": "error",
        "architecture/owned-inserts": ["error", ownedTables],
      },
    },
    {
      files: [
        "packages/database/src/features/agent-work/**",
        "packages/client-storage/src/agent-work/**",
      ],
      rules: { "architecture/machine-transitions": ["error", { allStatusWrites: true }] },
    },
    {
      files: TESTS,
      rules: {
        "architecture/machine-transitions": "off",
        "architecture/owned-inserts": "off",
      },
    },
    {
      files: ["packages/harness-runtime/src/adapters/**"],
      rules: { "architecture/capability-citations": "error" },
    },
  ],
} satisfies Pick<OxlintConfig, "jsPlugins" | "rules" | "overrides">;
