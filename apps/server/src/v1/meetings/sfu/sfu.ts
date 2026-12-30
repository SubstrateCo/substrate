import { meetingDescription, partytracksTrack } from "@substrate/contracts/meetings";

import { ServiceError } from "../../../shared/service-result";
import { Effect } from "effect";
import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http";
import { z } from "zod";

export type MeetingSfuConfig = { appId: string; appSecret: string; apiURL?: string };
export type MeetingFetch = (url: string, init?: RequestInit) => Promise<Response>;
const resource = z.object({
  location: partytracksTrack.shape.location.optional(),
  mid: z.string().optional(),
  trackName: z.string().optional(),
  sessionId: z.string().optional(),
  status: z.string().optional(),
  errorCode: z.string().optional(),
});
const response = z.object({
  sessionId: z.string().optional(),
  errorCode: z.string().optional(),
  sessionDescription: meetingDescription.optional(),
  requiresImmediateRenegotiation: z.boolean().optional(),
  tracks: z.array(resource).optional(),
});
export type SfuTrack = z.output<typeof partytracksTrack>;
type SfuRequest = {
  tracks?: SfuTrack[] | { mid: string }[];
  sessionDescription?: z.output<typeof meetingDescription>;
  force?: boolean;
};

export class SfuError extends Error {
  constructor(
    public readonly sessionGone = false,
    /** The SFU refused the request without changing the session. The same request may be retried. */
    public readonly rejected = false,
  ) {
    super("Meeting media is unavailable. Reconnect to try again.");
    this.name = "SfuError";
  }
}

export async function withSfuError<T>(
  work: () => Promise<T>,
  onFailure?: (rejected: boolean) => Promise<void>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const isSfu = error instanceof SfuError;
    await onFailure?.(isSfu && error.rejected);
    if (isSfu) throw new ServiceError("CONFLICT", error.message);
    throw error;
  }
}

const transientCodes = new Set([
  "retryable_transient_error",
  "temporarily_unavailable_error",
  "transport_unavailable_error",
]);

function failure(status: number, errorCode?: string) {
  const sessionGone = status === 404 || status === 410;
  // 425 session_error: the transport is not connected yet. Other outcomes stay uncertain.
  const rejected =
    !sessionGone &&
    ((status === 425 && errorCode === "session_error") ||
      (errorCode !== undefined && transientCodes.has(errorCode)));
  return new SfuError(sessionGone, rejected);
}

export function createMeetingHttp(request: MeetingFetch, token: string, timeoutMs: number) {
  const transport = Object.assign(
    (url: URL | RequestInfo, init?: RequestInit) => request(String(url), init),
    { preconnect: fetch.preconnect },
  );
  return function send(
    message: HttpClientRequest.HttpClientRequest,
    readJson: (status: number) => boolean,
  ) {
    return Effect.gen(function* () {
      const client = HttpClient.withScope(yield* HttpClient.HttpClient);
      const result = yield* client.execute(HttpClientRequest.bearerToken(message, token));
      const data = readJson(result.status) ? yield* result.json : undefined;
      return { status: result.status, data };
    }).pipe(
      Effect.scoped,
      Effect.timeout(timeoutMs),
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, transport),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.runPromise,
    );
  };
}

export function createCloudflareSfu(config: MeetingSfuConfig, request: MeetingFetch = fetch) {
  const base = `${config.apiURL ?? "https://rtc.live.cloudflare.com/v1"}/apps/${encodeURIComponent(config.appId)}/sessions`;
  const send = createMeetingHttp(request, config.appSecret, 15_000);
  async function call(path: string, method: "POST" | "PUT" | "GET", body?: SfuRequest) {
    try {
      const message = HttpClientRequest.make(method)(`${base}/${path}`, {
        body: body === undefined ? undefined : HttpBody.raw(JSON.stringify(body)),
      }).pipe(HttpClientRequest.setHeader("Content-Type", "application/json"));
      const { status, data } = await send(message, (code) => code !== 404 && code !== 410);
      const parsed = response.safeParse(data);
      if (status < 200 || status >= 300 || !parsed.success || parsed.data.errorCode)
        throw failure(status, parsed.data?.errorCode);
      return parsed.data;
    } catch (error) {
      if (error instanceof SfuError) throw error;
      throw new SfuError();
    }
  }
  return {
    available: true,
    requireAvailable() {},
    appId: config.appId,
    async createSession() {
      // Create without SDP: a lost response cannot leave an untracked media publication.
      const result = await call("new", "POST");
      if (!result.sessionId) throw new SfuError();
      return result.sessionId;
    },
    tracks(
      sessionId: string,
      tracks: SfuTrack[],
      sessionDescription?: z.output<typeof meetingDescription>,
    ) {
      return call(`${encodeURIComponent(sessionId)}/tracks/new`, "POST", {
        tracks,
        sessionDescription,
      });
    },
    async update(sessionId: string, tracks: (SfuTrack & { mid: string })[]) {
      const result = await call(`${encodeURIComponent(sessionId)}/tracks/update`, "PUT", {
        tracks,
      });
      // UpdateTracksResponse has no SDP. Layer changes reuse the negotiated transceiver.
      if (
        result.requiresImmediateRenegotiation ||
        tracks.some(
          ({ mid }) => !result.tracks?.some((track) => track.mid === mid && !track.errorCode),
        )
      )
        throw new SfuError();
      return result;
    },
    renegotiate(sessionId: string, sessionDescription: z.output<typeof meetingDescription>) {
      return call(`${encodeURIComponent(sessionId)}/renegotiate`, "PUT", { sessionDescription });
    },
    async closeNegotiated(
      sessionId: string,
      mids: string[],
      sessionDescription: z.output<typeof meetingDescription>,
    ) {
      const result = await call(`${encodeURIComponent(sessionId)}/tracks/close`, "PUT", {
        tracks: mids.map((mid) => ({ mid })),
        sessionDescription,
        force: false,
      });
      // Without an answer the endpoint cannot leave its offer state.
      if (result.sessionDescription?.type !== "answer" || result.requiresImmediateRenegotiation)
        throw new SfuError();
      // The answer applies even when some mids failed. Those stay open for forced cleanup.
      return { response: result, closed: confirmedClosed(result, mids) };
    },
    inspect(sessionId: string) {
      return call(encodeURIComponent(sessionId), "GET");
    },
    async close(sessionId: string, mids: string[]) {
      if (!mids.length) return [];
      const result = await call(`${encodeURIComponent(sessionId)}/tracks/close`, "PUT", {
        tracks: mids.map((mid) => ({ mid })),
        force: true,
      });
      // A 200 may contain partial failure. Only retire confirmed resources.
      return confirmedClosed(result, mids);
    },
  };
}

/** close_track_error means the track is absent or already closed. */
function confirmedClosed(result: z.output<typeof response>, mids: string[]) {
  return mids.filter((mid) =>
    result.tracks?.some(
      (track) => track.mid === mid && (!track.errorCode || track.errorCode === "close_track_error"),
    ),
  );
}
export type MeetingSfu = ReturnType<typeof createCloudflareSfu>;

export function createDisabledMeetingSfu(): MeetingSfu {
  const unavailable = () => {
    throw new ServiceError("CONFLICT", "Meeting media is not configured on this server.");
  };
  const request = async () => unavailable();
  return {
    available: false,
    requireAvailable: unavailable,
    appId: "",
    createSession: request,
    tracks: request,
    update: request,
    renegotiate: request,
    closeNegotiated: request,
    inspect: request,
    close: request,
  };
}
