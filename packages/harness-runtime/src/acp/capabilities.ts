import type { AdapterCapabilities } from "@substrate/contracts/harness-runtime";

import type { AcpPeerCapabilities } from "./api.ts";
import { compareVersions, parseVersion } from "./detect/detect.ts";
import type { InitializeResponse as InitializeResponseV2 } from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type { InitializeResponse } from "@agentclientprotocol/sdk/unstable";
import { z } from "zod";

const steeringMeta = z.object({ steering: z.object({ supported: z.literal(true) }) });
const antigravityPromptMeta = z.object({
  antigravity: z.object({ systemPrompt: z.object({ append: z.literal(true) }) }),
});

export function antigravityPromptAppend(initialized: InitializeResponse): boolean {
  return antigravityPromptMeta.safeParse(initialized.agentCapabilities?._meta).success;
}

/**
 * Reads an ACP v1 initialize result. Evidence, from the installed @agentclientprotocol/sdk
 * 2.15.0 (dist/v1/unstable/schema/types.gen.d.ts):
 * - loadSession: AgentCapabilities.loadSession (:1524).
 * - resume, close, delete, sessionOptions: sessionCapabilities.resume (:1768), .close (:1775),
 *   .delete (:1678), .options (:1751). Present and non-null means supported.
 * - additionalDirectories: sessionCapabilities.additionalDirectories (:1690).
 * - systemPrompt: sessionCapabilities.systemPrompt (:1697) means append; its mode.override
 *   (:1879) adds override.
 * - mcp: mcpCapabilities.http (:1627), .sse (:1631) and .acp (:1641). Stdio servers need no
 *   capability: they are the baseline McpServer variant (:5854-5860).
 * - logout, authStatus: agentCapabilities.auth.logout (:2074) and .status (:2067).
 * - steering: claude-agent-acp 0.117.1 advertises its `_session/steering` extension as
 *   InitializeResponse._meta.steering.supported (dist/v1/acp-agent.js:606-626).
 */
export function peerCapabilitiesV1(initialized: InitializeResponse): AcpPeerCapabilities {
  const agent = initialized.agentCapabilities ?? {};
  const session = agent.sessionCapabilities ?? {};
  const steeringSupported = steeringMeta.safeParse(initialized._meta).success;
  const version = parseVersion(initialized.agentInfo?.version ?? "");
  // agy changelog 1.5.0 documents steering via a second session/prompt.
  // t3code apps/server/src/provider/acp/AntigravityAcpSupport.ts:89-98 corroborates the gate.
  const promptSteering =
    initialized.agentInfo?.name === "Antigravity ACP Server" &&
    version !== undefined &&
    compareVersions(version, "1.5.0") >= 0;
  const nativeSteering = promptSteering ? "native" : "none";
  return {
    loadSession: agent.loadSession === true,
    resume: session.resume != null,
    close: session.close != null,
    delete: session.delete != null,
    sessionOptions: session.options != null,
    // SDK dist/v1/unstable/schema/types.gen.d.ts:1737, SessionCapabilities.status.
    sessionStatus: session.status != null,
    // SDK dist/v1/schema/types.gen.d.ts:1566-1574: sessionCapabilities.title enables set_title.
    sessionTitle: session.title != null,
    additionalDirectories: session.additionalDirectories != null,
    systemPrompt: {
      // ACP v1 AgentCapabilities._meta (SDK dist/v1/unstable/schema/types.gen.d.ts:1575).
      // agy 1.6.0 advertises append here, without the standard sessionCapabilities.systemPrompt.
      append: session.systemPrompt != null || antigravityPromptAppend(initialized),
      override: session.systemPrompt?.mode?.override != null,
    },
    mcp: {
      http: agent.mcpCapabilities?.http === true,
      sse: agent.mcpCapabilities?.sse === true,
      stdio: true,
      acp: agent.mcpCapabilities?.acp === true,
    },
    steering: steeringSupported ? "extension" : nativeSteering,
    logout: agent.auth?.logout != null,
    authStatus: agent.auth?.status != null,
    // SDK schema/v1/schema.unstable.json:2760: quota enables status and status_update.
    quota: agent.quota != null,
  };
}

/**
 * Reads an ACP v2 initialize result. Evidence, from the installed @agentclientprotocol/sdk 2.15.0
 * (dist/v2/unstable/schema/types.gen.d.ts):
 * - capabilities.session (:1849): present means the baseline session/new, list, resume, close,
 *   prompt, cancel and update (:1841-1848). So resume and close need no marker, and loadSession
 *   is session/resume with replayFrom (ResumeSessionRequest.replayFrom :7832).
 * - delete, sessionOptions: session.delete (:1932) and session.options (:2004).
 * - additionalDirectories: session.additionalDirectories (:1943).
 * - systemPrompt: session.systemPrompt (:1950) means append; its mode.override (:2371) adds
 *   override.
 * - mcp: session.mcp (:1925) with stdio (:2207), http (:2214) and acp (:2227). v2 makes stdio an
 *   explicit marker and has no SSE transport.
 * - logout: no marker. A non-empty authMethods (:1777) means the agent must
 *   support auth/login and auth/logout. authStatus: capabilities.auth.status (:1858, :2529).
 * - steering: native. A session/prompt sent while foreground work runs is inserted or held and
 *   never rejected for being busy (dist/v2/bindings.d.ts:740-746). Its response is the
 *   insertion receipt (PromptResponse.messageId :4667). Needs capabilities.session.
 */
export function peerCapabilitiesV2(initialized: InitializeResponseV2): AcpPeerCapabilities {
  const capabilities = initialized.capabilities ?? {};
  const session = capabilities.session;
  return {
    loadSession: session != null,
    resume: session != null,
    close: session != null,
    delete: session?.delete != null,
    sessionOptions: session?.options != null,
    // SDK dist/v2/unstable/schema/types.gen.d.ts:1990, SessionCapabilities.status.
    sessionStatus: session?.status != null,
    // SDK dist/v2/schema/types.gen.d.ts:1792-1800: session.title enables set_title.
    sessionTitle: session?.title != null,
    additionalDirectories: session?.additionalDirectories != null,
    systemPrompt: {
      append: session?.systemPrompt != null,
      override: session?.systemPrompt?.mode?.override != null,
    },
    mcp: {
      http: session?.mcp?.http != null,
      sse: false,
      stdio: session?.mcp?.stdio != null,
      acp: session?.mcp?.acp != null,
    },
    steering: session != null ? "native" : "none",
    logout: (initialized.authMethods ?? []).length > 0,
    authStatus: capabilities.auth?.status != null,
    // SDK schema/v2/schema.unstable.json:3282: quota enables status and status_update.
    quota: capabilities.quota != null,
  };
}

/**
 * Evidence, from the installed @agentclientprotocol/sdk 2.15.0
 * (dist/v1/unstable/schema/types.gen.d.ts):
 * - usage: session/update "usage_update" carries used and size context tokens (:3628, :4081).
 * - noAskProfile: session/request_permission is answered with a reject option
 *   (PermissionOptionKind :655) or the "cancelled" outcome (:6852), and
 *   elicitation/create with the "decline" action (:7003).
 * - compact: the agent lists slash commands in "available_commands_update" (:3620, :3972), and
 *   session/prompt accepts text (:6761). On only when the session lists "compact".
 * - steer, steerEvidence: the `_session/steering` extension (see peerCapabilitiesV1). Its
 *   "injected" outcome is the agent's receipt that the text joined the running turn. On only
 *   when the agent advertises the extension.
 * - agy uses a second v1 session/prompt. A correlated successful prompt response
 *   (dist/v1/unstable/schema/types.gen.d.ts, PromptResponse) confirms that prompt ran.
 * - interruptReceipt: session/cancel is a notification with no result. Injected steering is
 *   never queued, so nothing can still be queued at an interrupt. Off.
 *
 * The same flags hold on v2 (dist/v2/unstable/schema/types.gen.d.ts): usage_update (:5466),
 * reject options (PermissionOptionKind :1082), the "cancelled" permission outcome (:8227),
 * the "decline" elicitation action (:8291), available_commands_update (:5367). v2 steering is
 * native (see peerCapabilitiesV2): the prompt response's messageId is the receipt. A held
 * steer that the turn outlives is withdrawn with $/cancel_request before the turn ends.
 */
export function adapterCapabilities(
  peer: AcpPeerCapabilities,
  commands: ReadonlySet<string>,
): AdapterCapabilities {
  const steer = peer.steering !== "none";
  return {
    steer,
    steerEvidence: steer,
    compact: commands.has("compact"),
    usage: true,
    noAskProfile: true,
    interruptReceipt: false,
  };
}
