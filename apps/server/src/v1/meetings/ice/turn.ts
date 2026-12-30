import type { MeetingIceServer } from "@substrate/contracts/meetings";

import { ServiceError } from "../../../shared/service-result";
import { createMeetingHttp, type MeetingFetch } from "../sfu/sfu";
import { HttpBody, HttpClientRequest } from "effect/http";
import { z } from "zod";

export type MeetingTurnConfig = { keyId: string; apiToken: string };
interface IssuedMeetingIce {
  iceServers: MeetingIceServer[];
  username?: string;
}
export interface MeetingIce {
  canRevoke: boolean;
  issue(this: void, organizationId: string): Promise<IssuedMeetingIce>;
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
  const send = createMeetingHttp(request, apiToken, 10_000);
  function segment(value: string) {
    try {
      return encodeURIComponent(value);
    } catch {
      throw unavailable();
    }
  }
  const base = () => `https://rtc.live.cloudflare.com/v1/turn/keys/${segment(keyId)}/credentials`;
  async function issue(organizationId: string): Promise<IssuedMeetingIce> {
    // Cloudflare's examples and PartyTracks use 24 h; credentials may last up to 48 h.
    const payload = { ttl: 86_400, customIdentifier: `org:${organizationId}` };
    const message = HttpClientRequest.post(`${base()}/generate-ice-servers`, {
      body: HttpBody.raw(JSON.stringify(payload), { contentType: "application/json" }),
    });
    const result = await send(message, (status) => status >= 200 && status < 300).catch(() => {
      throw unavailable();
    });
    const parsed = credentials.safeParse(result.data);
    const username = parsed.data?.iceServers.find((server) => server.username)?.username;
    if (!parsed.success || !username) throw unavailable();
    return { iceServers: parsed.data.iceServers, username };
  }
  return {
    canRevoke: true,
    issue,
    async revoke(username) {
      const message = HttpClientRequest.post(`${base()}/${segment(username)}/revoke`);
      const result = await send(message, () => false).catch(() => {
        throw unavailable();
      });
      if (result.status !== 204 && result.status !== 404) throw unavailable();
    },
  };
}
