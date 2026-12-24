import { STORAGE_BYTES_PER_MEMBER } from "@substrate/contracts/files/input";
import {
  failure,
  inputErrorMessage,
  publicFailure,
  success,
  type ServiceErrorCode,
  type ServiceErrorReason,
  type ServiceResult,
} from "@substrate/contracts/result";
import {
  AccessDeniedError,
  AppDisabledError,
  BillingRequiredError,
  ConflictError,
  PermissionRequiredError,
  StorageQuotaExceededError,
  ValidationError,
} from "@substrate/database";

import { securityEvent } from "./security/events";
import { ZodError } from "zod";

const gigabytes = (bytes: number) => Math.floor(bytes / 1024 ** 3);
function storageQuotaMessage(quotaBytes: number) {
  return `This file does not fit in the workspace's ${gigabytes(quotaBytes)} GB of file storage. Delete files to make room, or add members: each member adds ${gigabytes(STORAGE_BYTES_PER_MEMBER)} GB.`;
}

export class ServiceError extends Error {
  constructor(
    public readonly code: ServiceErrorCode,
    message: string,
    public readonly reason?: ServiceErrorReason,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

export const createServiceResult =
  (log: (message: string, name: string) => void = console.error) =>
  async <T>(work: () => Promise<T>, signal?: AbortSignal): Promise<ServiceResult<T>> => {
    try {
      signal?.throwIfAborted();
      const data = await work();
      signal?.throwIfAborted();
      return success(data);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof ServiceError && error.code !== "INTERNAL_ERROR") {
        if (["UNAUTHENTICATED", "FORBIDDEN", "WORKSPACE_CHANGED"].includes(error.code))
          securityEvent({
            event: "access.denied",
            outcome: "denied",
            reason: error.reason ?? error.code,
          });
        const result = publicFailure(error.code, error.message, error.reason);
        if (error.retryAfterSeconds !== undefined)
          result.error.retryAfterSeconds = error.retryAfterSeconds;
        return result;
      }
      if (error instanceof ZodError)
        return publicFailure("INVALID_INPUT", inputErrorMessage(error, ["query"]));
      if (error instanceof AppDisabledError)
        return publicFailure("APP_DISABLED", "This app is disabled for this organization.");
      if (error instanceof BillingRequiredError)
        return publicFailure("BILLING_REQUIRED", error.message);
      if (error instanceof AccessDeniedError) {
        securityEvent({ event: "access.denied", outcome: "denied", reason: "access_denied" });
        return publicFailure("NOT_FOUND", "Item not found or access denied.");
      }
      if (error instanceof PermissionRequiredError) {
        securityEvent({ event: "access.denied", outcome: "denied", reason: "permission_required" });
        return publicFailure("FORBIDDEN", error.message);
      }
      if (error instanceof ValidationError) return publicFailure("INVALID_INPUT", error.message);
      if (error instanceof ConflictError) return publicFailure("CONFLICT", error.message);
      if (error instanceof StorageQuotaExceededError)
        return publicFailure("STORAGE_QUOTA_EXCEEDED", storageQuotaMessage(error.quotaBytes));
      log("Service operation failed", error instanceof Error ? error.name : "Unknown error");
      return failure("INTERNAL_ERROR", "The operation is unavailable. Please try again.");
    }
  };

export const serviceResult = createServiceResult();
