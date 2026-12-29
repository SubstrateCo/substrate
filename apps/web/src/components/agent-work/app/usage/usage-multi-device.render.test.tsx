import type { AgentStatusView } from "@substrate/contracts/agent-work";
import { defaultExecutionLimits, type AgentConfiguration } from "@substrate/contracts/agents";

import "@/api/device/controllers";
import {
  clearDeviceSession,
  resolveDevice,
  setDeviceIdentity,
  syncDeviceHomes,
  syncManagedDevices,
} from "@/api/device/runtime";
import { deviceA, deviceB, managedDevice } from "@/api/device/test-support";
import { appProviders } from "@/components/test-support";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import { z } from "zod";

await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => true,
  useCoarsePointer: () => false,
}));
const { UsagePage } = await import("./usage-page");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
  await import("@tanstack/react-router");

const deviceC = "a92a1e21-8b4d-4c8f-8e7b-3f1d0d4e7f21";

afterEach(() => {
  cleanup();
  clearDeviceSession();
});

function setupDevices() {
  clearDeviceSession();
  setDeviceIdentity("user", "org");
  syncManagedDevices("user", [
    managedDevice({
      deviceId: deviceA,
      name: "Office Mac",
      customName: "Office Mac",
      online: true,
    }),
    managedDevice({
      deviceId: deviceB,
      name: "Build VPS",
      customName: "Build VPS",
      online: true,
    }),
    managedDevice({
      deviceId: deviceC,
      name: "Travel Laptop",
      customName: "Travel Laptop",
      online: false,
      directEndpoints: [],
      relayConnected: false,
    }),
  ]);
  syncDeviceHomes(
    "user",
    new Map([
      ["research", deviceA],
      ["builder", deviceB],
      ["traveler", deviceC],
    ]),
  );

  const clientA = resolveDevice("org", deviceA);
  const clientB = resolveDevice("org", deviceB);
  if (clientA.kind !== "device" || clientB.kind !== "device")
    throw new Error("Expected managed test devices to resolve.");

  const bucket = Date.parse("2026-12-26T00:00:00Z");
  clientA.connection.client.usage = async () => ({
    buckets: [bucket],
    rows: [
      {
        bucket,
        userAgentId: "research",
        harness: "codex",
        model: "gpt-5",
        turns: 4,
        pricedTurns: 4,
        costUsd: 1.5,
        tokens: 1_000,
        input: 800,
        output: 200,
        cacheRead: 400,
        cacheWrite: 0,
        reasoning: 50,
      },
    ],
  });
  clientA.connection.client.homedAgents = async () => [
    { userAgentId: "research", liveTurnIds: [] },
  ];
  clientA.connection.client.harnessQuota = async () => ({
    pools: [{ poolId: "plan", meters: [{ meterId: "weekly", window: "P7D", usedPercent: 92 }] }],
    accounts: [{ label: "Mac Work", email: "mac@example.com", active: true }],
  });
  clientA.connection.client.harnessModels = async () => ({
    harness: "codex",
    status: "ready",
    models: [],
    auth: {
      methods: [],
      signOut: true,
      accounts: [{ label: "Mac Work", email: "mac@example.com", active: true }],
    },
  });

  clientB.connection.client.usage = async () => ({
    buckets: [bucket],
    rows: [
      {
        bucket,
        userAgentId: "builder",
        harness: "claude",
        model: "claude-sonnet",
        turns: 6,
        pricedTurns: 6,
        costUsd: 3.5,
        tokens: 2_000,
        input: 1_500,
        output: 500,
        cacheRead: 500,
        cacheWrite: 0,
        reasoning: 100,
      },
    ],
  });
  clientB.connection.client.homedAgents = async () => [{ userAgentId: "builder", liveTurnIds: [] }];
  clientB.connection.client.harnessQuota = async () => ({
    pools: [{ poolId: "plan", meters: [{ meterId: "weekly", window: "P7D", usedPercent: 25 }] }],
    accounts: [{ label: "VPS Prod", email: "vps@example.com", active: true }],
  });
  clientB.connection.client.harnessModels = async () => ({
    harness: "claude",
    status: "ready",
    models: [],
    auth: {
      methods: [],
      signOut: true,
      accounts: [{ label: "VPS Prod", email: "vps@example.com", active: true }],
    },
  });
}

const agents: AgentConfiguration[] = [
  {
    id: "research",
    organizationId: "org",
    name: "Research",
    kind: "harness",
    harness: "codex",
    model: "gpt-5",
    instructions: "",
    avatar: "",
    enabled: true,
    isDefault: false,
    disabledApps: [],
    substrateGuide: true,
    maxConcurrentTurns: 1,
    executionLimits: defaultExecutionLimits,
  },
  {
    id: "builder",
    organizationId: "org",
    name: "Builder",
    kind: "harness",
    harness: "claude",
    model: "claude-sonnet",
    instructions: "",
    avatar: "",
    enabled: true,
    isDefault: false,
    disabledApps: [],
    substrateGuide: true,
    maxConcurrentTurns: 1,
    executionLimits: defaultExecutionLimits,
  },
  {
    id: "traveler",
    organizationId: "org",
    name: "Traveler",
    kind: "harness",
    harness: "claude",
    model: "claude-sonnet",
    instructions: "",
    avatar: "",
    enabled: true,
    isDefault: false,
    disabledApps: [],
    substrateGuide: true,
    maxConcurrentTurns: 1,
    executionLimits: defaultExecutionLimits,
  },
];

const statuses: AgentStatusView[] = [
  {
    userAgentId: "research",
    agent: { actorId: "actor-research", name: "Research" },
    harness: "codex",
    state: "idle",
    queuedCount: 0,
    liveConversationId: null,
    liveThreadId: null,
    activity: null,
    updatedAt: "2026-12-27T12:00:00Z",
    device: { id: deviceA, name: "Office Mac", online: true },
    refreshInMs: null,
    quota: {
      receivedAt: "2026-12-27T12:00:00Z",
      pools: [{ poolId: "plan", meters: [{ meterId: "weekly", window: "P7D", usedPercent: 92 }] }],
    },
  },
  {
    userAgentId: "builder",
    agent: { actorId: "actor-builder", name: "Builder" },
    harness: "claude",
    state: "idle",
    queuedCount: 0,
    liveConversationId: null,
    liveThreadId: null,
    activity: null,
    updatedAt: "2026-12-27T12:00:00Z",
    device: { id: deviceB, name: "Build VPS", online: true },
    refreshInMs: null,
    quota: {
      receivedAt: "2026-12-27T12:00:00Z",
      pools: [{ poolId: "plan", meters: [{ meterId: "weekly", window: "P7D", usedPercent: 25 }] }],
    },
  },
  {
    userAgentId: "traveler",
    agent: { actorId: "actor-traveler", name: "Traveler" },
    harness: "claude",
    state: "idle",
    queuedCount: 0,
    liveConversationId: null,
    liveThreadId: null,
    activity: null,
    updatedAt: "2026-12-27T12:00:00Z",
    device: { id: deviceC, name: "Travel Laptop", online: false },
    refreshInMs: null,
    quota: null,
  },
];

test("aggregates usage across all devices, supports device grouping/filtering, and shows multi-device limits", async () => {
  setupDevices();
  const { Providers, client } = await appProviders({
    scope: { userId: "user", organizationId: "org" },
  });
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/agents",
    validateSearch: z.object({ usageTab: z.literal("limits").optional() }),
    component: () => (
      <Providers>
        <UsagePage
          agents={agents}
          limits={{
            catalog: "ready",
            statuses: { status: "ready", data: statuses, error: null },
            refreshing: false,
            onRefresh: () => {},
          }}
        />
      </Providers>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/agents"] }),
  });
  await router.load();
  const view = render(<RouterProvider router={router} />);
  try {
    // Aggregated totals across Office Mac ($1.50, 4 turns) + Build VPS ($3.50, 6 turns)
    await view.findAllByText("$5.00");
    expect(view.getAllByText("10").length).toBeGreaterThan(0);
    expect(
      view.getByText("Showing usage from 2 of 3 devices. Offline: Travel Laptop."),
    ).toBeDefined();

    // Switch Overview visualization from Model grouping to Device grouping
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Group by: Model" })));
    await act(async () => fireEvent.click(view.getByRole("option", { name: "Device" })));
    await view.findByRole("heading", { name: "Daily cost by device" });
    expect(view.getByRole("region", { name: "Device breakdown" })).toBeDefined();
    expect(view.getAllByText("Build VPS").length).toBeGreaterThan(0);
    expect(view.getAllByText("Office Mac").length).toBeGreaterThan(0);

    // Filter to a single device (Office Mac)
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Filter" })));
    await act(async () => fireEvent.click(view.getByRole("option", { name: "Device" })));
    await act(async () => fireEvent.click(view.getByRole("option", { name: /Office Mac/ })));
    await act(async () => fireEvent.keyDown(document, { key: "Escape" }));
    await waitFor(() => expect(view.getAllByText("$1.50").length).toBeGreaterThan(0));
    expect(view.queryByText(/Offline: Travel Laptop/)).toBeNull();

    // Switch to Limits tab — inherits the Office Mac device filter and shows live signed-in account
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Limits" }), { button: 0, ctrlKey: false }),
    );
    await view.findByText("8% left");
    await view.findByText("Signed in: mac@example.com");
    expect(view.queryByText("75% left")).toBeNull();

    // Remove the Device filter on Limits to view All devices and switch to By device cards
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Remove Device filter" })),
    );
    await view.findByText("75% left");
    await view.findByText("Signed in: vps@example.com");
    expect(view.getByText("2 of 3 devices online")).toBeDefined();
    expect(view.getByText("1 near limit")).toBeDefined();

    await act(async () => fireEvent.click(view.getByRole("button", { name: "Group by: Harness" })));
    await act(async () => fireEvent.click(view.getByRole("option", { name: "Device" })));
    expect(view.getByRole("region", { name: "Office Mac limits" })).toBeDefined();
    expect(view.getByRole("region", { name: "Build VPS limits" })).toBeDefined();
    expect(view.getByRole("region", { name: "Travel Laptop limits" })).toBeDefined();
  } finally {
    view.unmount();
    client.clear();
  }
});
