import { z } from "zod";

export const tunnelLimits = {
  requestBytes: 256 * 1024,
  chunkBytes: 16 * 1024,
  frameBytes: 384 * 1024,
  streamBytes: 64 * 1024 * 1024,
  bufferedBytes: 256 * 1024,
  concurrentRequests: 32,
} as const;
export const deviceSessionHeader = "X-Substrate-Device-Session";
const id = z.uuid();
const value = z
  .string()
  .max(4096)
  .refine((s) => !/[\r\n\0]/.test(s));
export const tunnelRequestHeaders = z.strictObject({
  authorization: z
    .string()
    .regex(/^Bearer [A-Za-z0-9_-]{43}$/)
    .optional(),
  "content-type": value.optional(),
  accept: value.optional(),
});
export const tunnelResponseHeaders = z.strictObject({
  "content-type": value.optional(),
  "cache-control": value.optional(),
});
const base64 = (bytes: number) =>
  z
    .string()
    .max(4 * Math.ceil(bytes / 3))
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)
    .refine((s) => (s.length / 4) * 3 - (s.endsWith("==") ? 2 : Number(s.endsWith("="))) <= bytes);
export const tunnelPath = z
  .string()
  .max(8192)
  .refine((path) => {
    if (!path.startsWith("/v1/") || /[\\\r\n\0#]/.test(path)) return false;
    const url = new URL(path, "http://device.invalid");
    return (
      url.origin === "http://device.invalid" &&
      url.pathname.startsWith("/v1/") &&
      !url.pathname.startsWith("/v1/local/") &&
      !/%(?:2e|2f|5c)/i.test(url.pathname)
    );
  }, "Only Device API paths are allowed.");
/** Binary HTTP bodies are base64 encoded; every frame and stream has a fixed budget. */
export const deviceTunnelFrame = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("request"),
    id,
    method: z.enum(["GET", "POST"]),
    path: tunnelPath,
    headers: tunnelRequestHeaders,
    body: base64(tunnelLimits.requestBytes).optional(),
  }),
  z.strictObject({
    type: z.literal("response-head"),
    id,
    status: z.number().int().min(200).max(599),
    headers: tunnelResponseHeaders,
  }),
  z.strictObject({ type: z.literal("response-chunk"), id, body: base64(tunnelLimits.chunkBytes) }),
  z.strictObject({ type: z.literal("response-end"), id }),
  z.strictObject({ type: z.literal("cancel"), id }),
  z.strictObject({
    type: z.literal("error"),
    id,
    code: z.enum(["DEVICE_OFFLINE", "LIMIT_EXCEEDED", "REQUEST_FAILED"]),
  }),
  z.strictObject({ type: z.literal("ping") }),
  z.strictObject({ type: z.literal("pong") }),
]);
export type DeviceTunnelFrame = z.infer<typeof deviceTunnelFrame>;
export const deviceOAuthCallbackQuery = z.strictObject({
  deviceId: z.uuid(),
  organizationId: z.string().min(1).max(200),
  challengeId: z.uuid(),
  code: z.string().min(1).max(8192),
  state: z.string().min(1).max(512),
  iss: z.string().max(2048).optional(),
});
