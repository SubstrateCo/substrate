import { peerCapabilitiesV1 } from "../capabilities.ts";
import { peerStrategyV1 } from "./peer-strategy.ts";
import type { InitializeResponse } from "@agentclientprotocol/sdk/unstable";
import { expect, test } from "bun:test";

const root = "11111111-2222-4333-8444-555555555555";
const child = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test.each([
  ["1.4.9", "none"],
  ["1.5.0", "native"],
  ["1.6.0", "native"],
  ["unknown", "none"],
] as const)("Antigravity %s retains its native steering gate", (version, steering) => {
  const initialized: InitializeResponse = {
    protocolVersion: 1,
    agentInfo: { name: "Antigravity ACP Server", version },
  };
  const peer = peerStrategyV1(initialized);
  expect(peerCapabilitiesV1(initialized, peer).steering).toBe(steering);
  expect(peer.permissionChild?.(root, `${child}:tool`)).toBe(child);
  expect(peer.createChildWork?.(root).active).toBe(false);
});

test("another peer does not interpret prefixed tool IDs as Antigravity children", () => {
  const initialized: InitializeResponse = {
    protocolVersion: 1,
    agentInfo: { name: "Other ACP Server", version: "1.6.0" },
  };
  const peer = peerStrategyV1(initialized);
  expect(peerCapabilitiesV1(initialized, peer).steering).toBe("none");
  expect(peer.permissionChild?.(root, `${child}:tool`)).toBeUndefined();
  expect(
    peer.forwardedChild?.(root, {
      sessionUpdate: "tool_call",
      toolCallId: `${child}:tool`,
      title: "Read",
    }),
  ).toBeUndefined();
  expect(peer.createChildWork?.(root)).toBeUndefined();
});

test.each(["Antigravity ACP Server", "Other ACP Server"])(
  "%s uses advertised extensions independently of peer identity",
  (name) => {
    const initialized: InitializeResponse = {
      protocolVersion: 1,
      agentInfo: { name, version: "1.6.0" },
      _meta: { steering: { supported: true } },
      agentCapabilities: {
        _meta: { antigravity: { systemPrompt: { append: true } } },
      },
    };
    expect(peerCapabilitiesV1(initialized)).toMatchObject({
      steering: "extension",
      systemPrompt: { append: true, override: false },
    });
    initialized._meta = { steering: { supported: false } };
    initialized.agentCapabilities = {
      _meta: { antigravity: { systemPrompt: { append: false } } },
    };
    expect(peerCapabilitiesV1(initialized)).toMatchObject({
      steering: name === "Antigravity ACP Server" ? "native" : "none",
      systemPrompt: { append: false, override: false },
    });
  },
);
