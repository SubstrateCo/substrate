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
  const unavailable = () =>
    new ServiceError("CONFLICT", "Meeting relay credentials are unavailable. Try again.");
  async function issue(organizationId?: string): Promise<IssuedMeetingIce> {
    let result: Response;
    try {
      result = await request(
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
    } catch {
      throw unavailable();
    }
    if (!result.ok) throw unavailable();
    const parsed = credentials.safeParse(await result.json().catch(() => null));
    const username = parsed.data?.iceServers.find((server) => server.username)?.username;
    if (!parsed.success || !username) throw unavailable();
    return { iceServers: parsed.data.iceServers, username };
  }
  return {
    canRevoke: true,
    issue,
    async revoke(username) {
      let result: Response;
      try {
        result = await request(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/${encodeURIComponent(username)}/revoke`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${apiToken}` },
            signal: AbortSignal.timeout(10_000),
            redirect: "error",
          },
        );
      } catch {
        throw unavailable();
      }
      if (result.status !== 204 && result.status !== 404) throw unavailable();
    },
  };
}
