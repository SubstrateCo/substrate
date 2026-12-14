import type { ServiceErrorCode, ServiceFailure, ServiceResult } from "./result";

export type ApiInput<T> = { data: T; signal?: AbortSignal };
export type ApiResponse<T> = { status: number; json(): Promise<ServiceResult<T>> };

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
  ) {
    super(message);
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
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      "INTERNAL_ERROR",
      "The server returned an invalid response.",
      resolved.status,
    );
  }
  if (!result.success) {
    throw new ApiError(result.error.code, result.error.message, resolved.status, result.error);
  }
  return result.data;
}
