import { z } from "zod";

export const endpointSchema = z.object({
  port: z.number().int().min(1).max(65535),
  token: z
    .string()
    .min(32)
    .max(512)
    .regex(/^[\w-]+$/u),
  apiVersion: z.literal("2"),
  pid: z.number().int().positive(),
});
export type HexEndpoint = z.infer<typeof endpointSchema>;
const recordingSchema = z.object({
  id: z.number().int().nonnegative(),
  ownerToken: z
    .string()
    .min(32)
    .max(512)
    .regex(/^[\w-]+$/u),
});
export type HexRecording = z.infer<typeof recordingSchema>;
export class HexError extends Error {}

const messages = new Map([
  ["dictation-busy", "Hex is already recording. Finish that recording first."],
  ["service-capture-unavailable", "Open Hex and finish its setup, or update Hex to use dictation."],
  ["microphone-lost", "Hex lost the microphone. Check your device and try again."],
  ["dictation-not-active", "The Hex recording ended. Please try again."],
  ["lease-expired", "The connection to Hex was lost. Please try again."],
]);

export function hexClient(endpoint: HexEndpoint, request: typeof fetch = fetch) {
  async function call(path: string, method = "GET", recording?: HexRecording) {
    const headers = new Headers({ authorization: `Bearer ${endpoint.token}` });
    if (method === "POST") headers.set("content-type", "application/json");
    if (recording) headers.set("x-hex-dictation-token", recording.ownerToken);
    const response = await request(`http://127.0.0.1:${endpoint.port}${path}`, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(path.endsWith("/finish") ? 125_000 : 5_000),
      headers,
      body: path === "/dictations" ? JSON.stringify({ source: "Substrate" }) : undefined,
    });
    if (!response.ok) {
      const error = z
        .object({ code: z.string() })
        .safeParse(await response.json().catch(() => null));
      throw new HexError(
        (error.success && messages.get(error.data.code)) ||
          (response.status === 401
            ? "Could not authenticate with Hex. Restart Hex and try again."
            : "Hex could not complete dictation. Check that Hex is ready and try again."),
      );
    }
    if (response.status === 204) return null;
    return response.json();
  }
  return {
    async ready(requireCapture = true) {
      z.object({ apiVersion: z.literal("2") }).parse(await call("/health"));
      const capabilities = z
        .object({ serviceCapture: z.boolean() })
        .parse(await call("/capabilities"));
      if (requireCapture && !capabilities.serviceCapture)
        throw new HexError("Open Hex and finish its setup, or update Hex to use dictation.");
    },
    async start() {
      return recordingSchema.parse(await call("/dictations", "POST"));
    },
    async finish(recording: HexRecording) {
      const result = await call(`/dictations/${recording.id}/finish`, "POST", recording);
      return z.object({ transcript: z.string() }).parse(result).transcript;
    },
    async cancel(recording: HexRecording) {
      await call(`/dictations/${recording.id}/cancel`, "POST", recording);
    },
    async heartbeat(recording: HexRecording) {
      await call(`/dictations/${recording.id}/heartbeat`, "POST", recording);
    },
  };
}
export type HexClient = ReturnType<typeof hexClient>;

export async function transcribeHex(endpoint: HexEndpoint, audio: Uint8Array, signal: AbortSignal) {
  const headers = { authorization: `Bearer ${endpoint.token}` };
  const modelsResponse = await fetch(`http://127.0.0.1:${endpoint.port}/models`, {
    headers,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
  });
  if (!modelsResponse.ok) throw new HexError("Could not check Hex models. Open Hex and try again.");
  const models = z
    .array(
      z.object({
        id: z.string(),
        installed: z.boolean(),
        verified: z.boolean(),
        languages: z.array(z.string()),
        supportsLanguageDetection: z.boolean(),
      }),
    )
    .parse(await modelsResponse.json())
    .filter((model) => model.installed && model.verified);
  const model = models.find((model) => model.supportsLanguageDetection) ?? models.at(0);
  if (!model) throw new HexError("Open Hex and install a transcription model first.");
  const language = model.supportsLanguageDetection ? "auto" : model.languages.at(0);
  if (!language) throw new HexError("This Hex model has no supported language.");
  const query = new URLSearchParams({ model: model.id, language });
  const response = await fetch(`http://127.0.0.1:${endpoint.port}/transcriptions?${query}`, {
    method: "POST",
    redirect: "error",
    headers: { ...headers, "content-type": "audio/wav" },
    body: audio.slice().buffer,
    signal: AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]),
  });
  if (!response.ok)
    throw new HexError(
      response.status === 429
        ? "Hex is busy. Try transcribing again in a moment."
        : "Hex could not transcribe this audio. Open Hex and check that a model is ready.",
    );
  return z.object({ transcript: z.string().max(100_000) }).parse(await response.json()).transcript;
}
