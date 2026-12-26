import type {
  ExternalAssistantConfiguration,
  ExternalProvider,
} from "@substrate/contracts/external-assistants";

import { assistantSetup, openSetupSummary, type SetupLineState } from "./connection-steps";
import { externalAssistantStatus, type ExternalAssistantStatus } from "./status";
import { describe, expect, test } from "bun:test";

type Connection = ExternalAssistantConfiguration["connection"];
type Fixture = Pick<ExternalAssistantConfiguration, "provider" | "enabled" | "verifiedAt"> & {
  connection: Connection;
};

const created = "2026-12-01T10:00:00.000Z";
const seen = "2026-12-01T10:05:00.000Z";
const replied = "2026-12-01T10:09:00.000Z";
const replaced = "2026-12-03T08:00:00.000Z";
const renews = "2026-12-02T10:00:00.000Z";

const empty: Connection = {
  kind: "key",
  connectedAt: null,
  keyPrefix: null,
  keyCreatedAt: null,
  lastSeenAt: null,
  signalUrl: "missing",
  webhook: null,
  eventSubscriptions: { active: 0, refreshBefore: null },
};

function assistant(
  provider: ExternalProvider,
  connection: Partial<Connection>,
  extra: { verifiedAt?: string; enabled?: boolean } = {},
): Fixture {
  return {
    provider,
    enabled: extra.enabled ?? true,
    verifiedAt: extra.verifiedAt ?? null,
    connection: {
      ...empty,
      kind: provider === "openai_dots" ? "oauth" : "key",
      ...connection,
    },
  };
}

const key = { keyPrefix: "sbx_abcdefgh", keyCreatedAt: created };
type Webhook = NonNullable<Connection["webhook"]>;
const verifiedWebhook: Webhook = {
  status: "active",
  endedReason: null,
  verifiedAt: seen,
  lastDeliveryAt: seen,
  lastStatus: "sent",
};
const refusedWebhook: Webhook = {
  status: "ended",
  endedReason: "refused",
  verifiedAt: null,
  lastDeliveryAt: null,
  lastStatus: "refused",
};
const subscribed = { eventSubscriptions: { active: 1, refreshBefore: renews } };

type Row = [
  name: string,
  fixture: Fixture,
  lines: [string, SetupLineState][],
  status: ExternalAssistantStatus,
  summary: string,
];

const rows: Row[] = [
  // Muse: key, then a signal URL it issues itself.
  [
    "muse not connected",
    assistant("muse", key),
    [
      ["connected", "pending"],
      ["instant", "pending"],
      ["test", "pending"],
    ],
    "waiting",
    "Not finished · next: Connected",
  ],
  [
    "muse connected, instant replies not set up by the assistant",
    assistant("muse", { ...key, lastSeenAt: seen }),
    [
      ["connected", "done"],
      ["instant", "attention"],
      ["test", "pending"],
    ],
    "setup-incomplete",
    "Not finished · next: Instant replies",
  ],
  [
    "muse with instant replies, no reply yet",
    assistant("muse", { ...key, lastSeenAt: seen, signalUrl: "active" }),
    [
      ["connected", "done"],
      ["instant", "done"],
      ["test", "pending"],
    ],
    "setup-incomplete",
    "Not finished · next: Test message",
  ],
  [
    "muse verified",
    assistant("muse", { ...key, lastSeenAt: seen, signalUrl: "active" }, { verifiedAt: replied }),
    [
      ["connected", "done"],
      ["instant", "done"],
      ["test", "done"],
    ],
    "connected",
    "Complete",
  ],
  [
    "muse off",
    assistant(
      "muse",
      { ...key, lastSeenAt: seen, signalUrl: "active" },
      { verifiedAt: replied, enabled: false },
    ),
    [
      ["connected", "done"],
      ["instant", "done"],
      ["test", "done"],
    ],
    "off",
    "Complete",
  ],
  [
    "muse after a key replace",
    assistant(
      "muse",
      { keyPrefix: "sbx_ijklmnop", keyCreatedAt: replaced, signalUrl: "ended" },
      { verifiedAt: replied },
    ),
    [
      ["connected", "pending"],
      ["instant", "pending"],
      ["test", "before"],
    ],
    "waiting",
    "Not finished · next: Connected",
  ],
  // Grok Bot: key, then the owner's webhook.
  [
    "grok not connected",
    assistant("grok_bot", key),
    [
      ["connected", "pending"],
      ["instant", "pending"],
      ["test", "pending"],
    ],
    "waiting",
    "Not finished · next: Connected",
  ],
  [
    "grok connected without a webhook",
    assistant("grok_bot", { ...key, lastSeenAt: seen }),
    [
      ["connected", "done"],
      ["instant", "pending"],
      ["test", "pending"],
    ],
    "setup-incomplete",
    "Not finished · next: Instant replies",
  ],
  [
    "grok with a refused webhook",
    assistant("grok_bot", { ...key, lastSeenAt: seen, webhook: refusedWebhook }),
    [
      ["connected", "done"],
      ["instant", "attention"],
      ["test", "pending"],
    ],
    "setup-incomplete",
    "Not finished · next: Instant replies",
  ],
  [
    "grok verified",
    assistant(
      "grok_bot",
      { ...key, lastSeenAt: seen, webhook: verifiedWebhook },
      { verifiedAt: replied },
    ),
    [
      ["connected", "done"],
      ["instant", "done"],
      ["test", "done"],
    ],
    "connected",
    "Complete",
  ],
  [
    "grok off",
    assistant(
      "grok_bot",
      { ...key, lastSeenAt: seen, webhook: verifiedWebhook },
      { verifiedAt: replied, enabled: false },
    ),
    [
      ["connected", "done"],
      ["instant", "done"],
      ["test", "done"],
    ],
    "off",
    "Complete",
  ],
  [
    "grok with a verified webhook before first contact",
    assistant("grok_bot", { ...key, webhook: verifiedWebhook }),
    [
      ["connected", "pending"],
      ["instant", "before"],
      ["test", "pending"],
    ],
    "waiting",
    "Not finished · next: Connected",
  ],
  [
    "grok after a key replace",
    assistant(
      "grok_bot",
      { keyPrefix: "sbx_ijklmnop", keyCreatedAt: replaced, webhook: verifiedWebhook },
      { verifiedAt: replied },
    ),
    [
      ["connected", "pending"],
      ["instant", "before"],
      ["test", "before"],
    ],
    "waiting",
    "Not finished · next: Connected",
  ],
  // OpenAI Dots: sign-in, then its own event subscription.
  [
    "dots not connected",
    assistant("openai_dots", {}),
    [
      ["connected", "pending"],
      ["instant", "pending"],
      ["test", "pending"],
    ],
    "not-connected",
    "Not finished · next: Connected",
  ],
  [
    "dots allowed, before it called in",
    assistant("openai_dots", { connectedAt: seen }),
    [
      ["connected", "done"],
      ["instant", "pending"],
      ["test", "pending"],
    ],
    "setup-incomplete",
    "Not finished · next: Instant replies",
  ],
  [
    "dots called in without subscribing",
    assistant("openai_dots", { connectedAt: seen, lastSeenAt: seen }),
    [
      ["connected", "done"],
      ["instant", "attention"],
      ["test", "pending"],
    ],
    "setup-incomplete",
    "Not finished · next: Instant replies",
  ],
  [
    "dots verified",
    assistant(
      "openai_dots",
      { connectedAt: seen, lastSeenAt: seen, ...subscribed },
      { verifiedAt: replied },
    ),
    [
      ["connected", "done"],
      ["instant", "done"],
      ["test", "done"],
    ],
    "connected",
    "Complete",
  ],
  [
    "dots off",
    assistant(
      "openai_dots",
      { connectedAt: seen, lastSeenAt: seen, ...subscribed },
      { verifiedAt: replied, enabled: false },
    ),
    [
      ["connected", "done"],
      ["instant", "done"],
      ["test", "done"],
    ],
    "off",
    "Complete",
  ],
  [
    "dots disconnected after a reply",
    assistant("openai_dots", { lastSeenAt: seen }, { verifiedAt: replied }),
    [
      ["connected", "pending"],
      ["instant", "pending"],
      ["test", "before"],
    ],
    "not-connected",
    "Not finished · next: Connected",
  ],
];

describe("assistantSetup", () => {
  test.each(rows)("%s", (_, fixture, lines, status, summary) => {
    const setup = assistantSetup(fixture);
    expect(setup.lines.map((line): [string, SetupLineState] => [line.key, line.state])).toEqual(
      lines,
    );
    expect(setup.complete).toBe(lines.every(([, state]) => state === "done"));
    expect(externalAssistantStatus(fixture)).toBe(status);
    // The summary names the next open line, so a line done before never reads as not done.
    expect(setup.summary).toBe(summary);
  });

  test("the Connected line says the one thing to do now, per kind", () => {
    const detail = (fixture: Fixture) => assistantSetup(fixture).lines[0]?.detail;
    expect(detail(assistant("muse", {}))).toBe(
      "Create a key, then paste it into the assistant's connector form.",
    );
    expect(detail(assistant("muse", key))).toBe("Paste the setup prompt into Muse.");
    expect(detail(assistant("grok_bot", key))).toBe("Paste the setup prompt into Grok.");
    expect(detail(assistant("openai_dots", {}))).toBe(
      "In ChatGPT, add a connector with this URL and allow the connection.",
    );
  });

  test("the Instant replies line names what happened and what to do", () => {
    const instant = (fixture: Fixture) =>
      assistantSetup(fixture).lines.find((line) => line.key === "instant");
    expect(instant(assistant("muse", key))?.detail).toBe(
      "The assistant sets this up from the setup prompt.",
    );
    expect(instant(assistant("muse", { ...key, lastSeenAt: seen }))?.detail).toBe(
      "It has not set this up. Paste the setup prompt again.",
    );
    expect(instant(assistant("grok_bot", { ...key, lastSeenAt: seen }))?.detail).toBe(
      'In Grok, open the "Substrate instant replies" routine and copy its POST URL and key.',
    );
    expect(
      instant(assistant("grok_bot", { ...key, lastSeenAt: seen, webhook: refusedWebhook }))?.detail,
    ).toBe("Grok refused the key. Replace the webhook.");
    expect(
      instant(
        assistant("grok_bot", {
          ...key,
          lastSeenAt: seen,
          webhook: { ...refusedWebhook, endedReason: "gone", lastStatus: "gone" },
        }),
      )?.detail,
    ).toBe("The webhook no longer exists in Grok. Replace the webhook.");
    expect(
      instant(
        assistant("grok_bot", {
          ...key,
          lastSeenAt: seen,
          webhook: { ...verifiedWebhook, verifiedAt: null, lastDeliveryAt: null, lastStatus: null },
        }),
      ),
    ).toMatchObject({ state: "pending", detail: "Waiting for the test wake." });
    expect(instant(assistant("openai_dots", { connectedAt: seen }))?.detail).toBe(
      "The assistant subscribes from the setup prompt.",
    );
    expect(
      instant(assistant("openai_dots", { connectedAt: seen, lastSeenAt: seen, ...subscribed })),
    ).toMatchObject({ detail: "Subscribed · renews before", until: renews, state: "done" });
  });

  test("each open line names the action that moves it on; the checklist shows the current one", () => {
    const actions = (fixture: Fixture) =>
      assistantSetup(fixture).lines.map((line) => [line.key, line.action]);
    expect(actions(assistant("grok_bot", { ...key, lastSeenAt: seen }))).toEqual([
      ["connected", null],
      ["instant", "webhook"],
      ["test", "send_test"],
    ]);
    expect(actions(assistant("openai_dots", {}))).toEqual([
      ["connected", "copy_url"],
      ["instant", "copy_prompt"],
      ["test", "send_test"],
    ]);
    expect(actions(assistant("muse", {}))).toEqual([
      ["connected", "create_key"],
      ["instant", "copy_prompt"],
      ["test", "send_test"],
    ]);
  });

  test.each(["failed", "refused", "rejected", "gone"] as const)(
    "a verified webhook stays complete through a %s wake",
    (lastStatus) => {
      const setup = assistantSetup(
        assistant(
          "grok_bot",
          {
            ...key,
            lastSeenAt: seen,
            webhook: { ...verifiedWebhook, lastStatus },
          },
          { verifiedAt: replied },
        ),
      );
      expect(setup.instant).toBe(true);
      expect(setup.complete).toBe(true);
    },
  );

  test.each(["gone", "refused"] as const)(
    "an ended webhook needs replacement even when it was verified: %s",
    (endedReason) => {
      const setup = assistantSetup(
        assistant(
          "grok_bot",
          {
            ...key,
            lastSeenAt: seen,
            webhook: { ...verifiedWebhook, status: "ended", endedReason },
          },
          { verifiedAt: replied },
        ),
      );
      expect(setup.instant).toBe(false);
      expect(setup.lines.find((line) => line.key === "instant")).toMatchObject({
        state: "attention",
        detail:
          endedReason === "gone"
            ? "The webhook no longer exists in Grok. Replace the webhook."
            : "Grok refused the key. Replace the webhook.",
      });
    },
  );
});

describe("openSetupSummary", () => {
  const summary = (fixture: Fixture, testSent = false) =>
    openSetupSummary(fixture, assistantSetup(fixture), testSent);

  test("lists each open line in plain words", () => {
    expect(summary(assistant("grok_bot", { ...key, lastSeenAt: seen }))).toEqual([
      "Instant replies is not set up. The assistant checks every few minutes.",
      "No test message was sent.",
    ]);
    expect(summary(assistant("openai_dots", {}))).toEqual([
      "The connection is not allowed yet.",
      "Instant replies is not set up. The assistant checks on its own schedule.",
      "No test message was sent.",
    ]);
    expect(summary(assistant("muse", key))).toEqual([
      "The assistant has not connected yet.",
      "Instant replies is not set up. The assistant checks every few minutes.",
      "No test message was sent.",
    ]);
  });

  test("says when instant replies stopped working, and when the test waits for a reply", () => {
    expect(
      summary(assistant("grok_bot", { ...key, lastSeenAt: seen, webhook: refusedWebhook }), true),
    ).toEqual([
      "Instant replies is not working. The assistant checks every few minutes.",
      "The assistant has not answered the test message yet.",
    ]);
  });

  test("leaves out a line done before: only the open line above it is still open", () => {
    // The webhook was set up before the first contact.
    expect(summary(assistant("grok_bot", { ...key, webhook: verifiedWebhook }))).toEqual([
      "The assistant has not connected yet.",
      "No test message was sent.",
    ]);
    // The first reply happened with the earlier key.
    expect(
      summary(
        assistant(
          "grok_bot",
          { keyPrefix: "sbx_ijklmnop", keyCreatedAt: replaced, webhook: verifiedWebhook },
          { verifiedAt: replied },
        ),
      ),
    ).toEqual(["The assistant has not connected yet."]);
  });

  test("is empty once every line is done", () => {
    expect(
      summary(
        assistant(
          "muse",
          { ...key, lastSeenAt: seen, signalUrl: "active" },
          { verifiedAt: replied },
        ),
      ),
    ).toEqual([]);
  });
});
