import {
  createPairingInput,
  deviceConnectGrantInput,
  localPairDeviceInput,
  updateDeviceCapabilitiesInput,
} from "./devices";
import { deviceEvent } from "./http";
import {
  deviceMemoryEntry,
  deviceTranscriptEntry,
  type DeviceMemoryEntry,
  type DeviceTranscriptEntry,
} from "./local-data";
import { expect, test } from "bun:test";

test("pairing distinguishes bundled devices and validates public key and organization boundaries", () => {
  const input = {
    installationId: crypto.randomUUID(),
    name: "Linux",
    platform: "linux",
    deviceKind: "standalone_daemon",
    protocolVersion: 1,
    runtimeVersion: "1.0.0",
    publicKeyThumbprint: "a".repeat(43),
    capabilities: { harnesses: ["claude"], interfacePreview: false, filesystemBrowse: true },
  };
  expect(createPairingInput.safeParse(input).success).toBe(true);
  expect(localPairDeviceInput.safeParse({ ...input, organizationIds: ["org"] }).success).toBe(
    false,
  );
  expect(
    deviceConnectGrantInput.safeParse({
      clientPublicKeyThumbprint: "a".repeat(43),
      organizationIds: ["org", "org"],
    }).success,
  ).toBe(false);
  expect(createPairingInput.safeParse({ ...input, publicKeyThumbprint: "bad" }).success).toBe(
    false,
  );
  expect(
    updateDeviceCapabilitiesInput.safeParse({
      protocolVersion: 0,
      runtimeVersion: "1",
      capabilities: input.capabilities,
      directEndpoints: [],
    }).success,
  ).toBe(false);
});

test("device events are versioned and reject unknown event shapes", () => {
  expect(
    deviceEvent.safeParse({ version: 1, id: "1", organizationId: "org", type: "resync" }).success,
  ).toBe(true);
  expect(
    deviceEvent.safeParse({ version: 2, id: "1", organizationId: "org", type: "resync" }).success,
  ).toBe(false);
  expect(
    deviceEvent.safeParse({ version: 1, id: "1", organizationId: "org", type: "unknown" }).success,
  ).toBe(false);
});

test("device reads preserve structured transcript and memory source references", () => {
  const turnId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const transcript: DeviceTranscriptEntry = {
    turnId,
    seq: 1,
    attempt: 1,
    itemId: null,
    createdAt: new Date().toISOString(),
    kind: "output",
    data: {
      kind: "message",
      id: crypto.randomUUID(),
      conversationId,
      threadId: null,
      createdAt: new Date().toISOString(),
      body: "Published response",
    },
  };
  expect(deviceTranscriptEntry.safeParse(transcript).success).toBe(true);
  expect(deviceTranscriptEntry.safeParse({ ...transcript, seq: -1 }).success).toBe(false);
  const memory: DeviceMemoryEntry = {
    id: crypto.randomUUID(),
    scope: { kind: "notes" },
    text: "Remember the source",
    expiresAt: null,
    originTurnId: turnId,
    originConversationId: conversationId,
    originThreadId: null,
    originPrivate: true,
    sources: [{ memoryId: null, turnId, conversationId, threadId: null, private: true }],
    createdAt: 1,
    updatedAt: 1,
  };
  expect(deviceMemoryEntry.safeParse(memory).success).toBe(true);
  expect(deviceMemoryEntry.safeParse({ ...memory, text: "x".repeat(100000) }).success).toBe(false);
});

test("agent-work events carry only scoped identifiers and an optional invalidation kind", () => {
  const event = {
    version: 1,
    id: "event",
    organizationId: "org-a",
    type: "agent-work",
    agentId: crypto.randomUUID(),
    turnId: crypto.randomUUID(),
    kind: "transcript",
  };
  expect(deviceEvent.safeParse(event).success).toBe(true);
  expect(
    deviceEvent.safeParse({ version: 1, id: "event", organizationId: "org-a", type: "agent-work" })
      .success,
  ).toBe(true);
  for (const invalid of [
    { ...event, organizationId: "" },
    { ...event, kind: "unknown" },
    { ...event, content: "private" },
    { ...event, turnId: "bad" },
  ])
    expect(deviceEvent.safeParse(invalid).success).toBe(false);
});
