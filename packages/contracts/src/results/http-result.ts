import { AuthError } from "../auth/error";
import { compatibilityPolicySchema } from "../compatibility";
import {
  serviceErrorCodes,
  type ServiceErrorCode,
  type ServiceFailure,
  type ServiceResult,
} from "./result";
import { z } from "zod";

export type ApiInput<T> = { data: T; signal?: AbortSignal };
export type ApiResponse<T> = { status: number; json(): Promise<ServiceResult<T>> };

const responseEnvelope = z.discriminatedUnion("success", [
  z.object({ success: z.literal(true), data: z.unknown().nonoptional() }),
  z.object({
    success: z.literal(false),
    error: z.object({
      code: z.enum(serviceErrorCodes),
      message: z.string(),
      userMessage: z.string().optional(),
      reason: z.enum(["EMAIL_NOT_VERIFIED", "CALENDAR_ACCESS_REQUIRED"]).optional(),
      compatibility: compatibilityPolicySchema.optional(),
      retryAfterSeconds: z.number().optional(),
    }),
  }),
]);

export class ApiError extends Error {
  public readonly userMessage?: string;
  public readonly reason?: ServiceFailure["reason"];
  public readonly compatibility?: ServiceFailure["compatibility"];
  public readonly retryAfterSeconds?: number;

  constructor(
    public readonly code: ServiceErrorCode,
    message: string,
    public readonly status: number,
    details: Pick<
      ServiceFailure,
      "userMessage" | "reason" | "compatibility" | "retryAfterSeconds"
    > = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ApiError";
    this.userMessage = details.userMessage;
    this.reason = details.reason;
    this.compatibility = details.compatibility;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}

export class NetworkError extends Error {
  constructor(cause: unknown) {
    super("Couldn’t reach the server.", { cause });
    this.name = "NetworkError";
  }
}

export async function readResult<T>(response: Promise<ApiResponse<T>>): Promise<T> {
  let resolved;
  try {
    resolved = await response;
  } catch (error) {
    if (error instanceof TypeError) throw new NetworkError(error);
    throw error;
  }
  let result;
  try {
    result = await resolved.json();
    responseEnvelope.parse(result);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      "INTERNAL_ERROR",
      "The server returned an invalid response.",
      resolved.status,
      {},
      { cause: error },
    );
  }
  if (!result.success) {
    throw new ApiError(result.error.code, result.error.message, resolved.status, result.error);
  }
  return result.data;
}

export function apiErrorMessage(
  error: Error,
  fallback = "We couldn’t complete this action. Please try again.",
): string {
  if (error instanceof NetworkError)
    return "Couldn’t reach the server. Check your connection and try again.";
  const status = "status" in error ? error.status : undefined;
  const code = "code" in error ? error.code : undefined;
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  switch (code) {
    case "UNAUTHENTICATED":
      return "Your session ended. Sign in again.";
    case "WORKSPACE_CHANGED":
      return "Your active workspace changed. Reload this page to continue.";
    case "INTERNAL_ERROR":
      return fallback;
  }
  if (error instanceof ApiError || error instanceof AuthError) {
    if (error.status !== undefined && error.status >= 500) return fallback;
    return error.userMessage || fallback;
  }
  return fallback;
}
