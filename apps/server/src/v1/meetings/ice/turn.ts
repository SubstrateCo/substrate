import type { MeetingIceServer } from "@substrate/contracts/meetings";

import { ServiceError } from "../../../shared/service-result";
import type { MeetingFetch } from "../sfu/sfu";
import { z } from "zod";

export type MeetingTurnConfig = { keyId: string; apiToken: string };
interface IssuedMeetingIce {
  iceServers: MeetingIceServer[];
  username?: string;
}
export interface MeetingIce {
  canRevoke: boolean;
  issue(this: void, organizationId?: string): Promise<IssuedMeetingIce>;
  revoke(this: void, username: string): Promise<void>;
}
const credentials = z.object({
  iceServers: z
    .array(
      z.object({
        urls: z.array(z.string().regex(/^(stun|turn|turns):/)).min(1),
        username: z.string().optional(),
        credential: z.string().optional(),
      }),
    )
    .min(1),
});

export function createMeetingIce(
  config?: MeetingTurnConfig,
  request: MeetingFetch = fetch,
  localSfu = false,
): MeetingIce {
  if (localSfu || !config)
    return {
      canRevoke: false,
      issue: async () => ({
        iceServers: localSfu ? [] : [{ urls: ["stun:stun.cloudflare.com:3478"] }],
      }),
      revoke: async () => {
        throw new ServiceError("CONFLICT", "Meeting relay revocation is not configured.");
      },
    };
  const { keyId, apiToken } = config;
  async function issue(organizationId?: string): Promise<IssuedMeetingIce> {
    try {
      const result = await request(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          // Cloudflare's examples and PartyTracks use 24 h; credentials may last up to 48 h.
          body: JSON.stringify({
            ttl: 86_400,
            customIdentifier: organizationId ? `org:${organizationId}` : undefined,
          }),
          signal: AbortSignal.timeout(10_000),
          redirect: "error",
        },
      );
      if (!result.ok)
        throw new ServiceError("CONFLICT", "Meeting relay credentials are unavailable. Try again.");
      const parsed = credentials.safeParse(await result.json());
      if (!parsed.success)
        throw new ServiceError("CONFLICT", "Meeting relay credentials are unavailable. Try again.");
      const username = parsed.data.iceServers.find((server) => server.username)?.username;
      if (!username)
        throw new ServiceError("CONFLICT", "Meeting relay credentials are unavailable. Try again.");
      return { iceServers: parsed.data.iceServers, username };
    } catch {
      throw new ServiceError("CONFLICT", "Meeting relay credentials are unavailable. Try again.");
    }
  }
  return {
    canRevoke: true,
    issue,
    async revoke(username) {
      try {
        const result = await request(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/${encodeURIComponent(username)}/revoke`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${apiToken}` },
            signal: AbortSignal.timeout(10_000),
            redirect: "error",
          },
        );
        if (result.status !== 204 && result.status !== 404) throw new Error("Revoke failed.");
      } catch {
        throw new ServiceError("CONFLICT", "Meeting relay credentials are unavailable. Try again.");
      }
    },
  };
}
