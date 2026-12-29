import { Schema } from "effect";

export class DeviceClientError extends Schema.TaggedError<
  DeviceClientError,
  { readonly brand: unique symbol }
>()("DeviceClientError", {
  code: Schema.Literals([
    "offline",
    "unauthorized",
    "revoked",
    "forbidden",
    "protocol",
    "cancelled",
  ]),
  message: Schema.String,
  status: Schema.optional(Schema.Number),
}) {}

export function deviceError(cause: unknown): DeviceClientError {
  if (cause instanceof DeviceClientError) return cause;
  if (cause instanceof DOMException && cause.name === "AbortError")
    return new DeviceClientError({ code: "cancelled", message: "Device request cancelled." });
  return new DeviceClientError({
    code: "offline",
    message: "This device is unavailable. Check that it is online and reachable.",
  });
}

export function responseError(response: Response): DeviceClientError {
  let code: DeviceClientError["code"] = "protocol";
  let message = "The device could not complete this request.";
  if (response.status >= 500) code = "offline";
  if (response.status === 401) {
    code = "unauthorized";
    message = "Connect to this device again.";
  }
  if (response.status === 403) {
    code = "forbidden";
    message = "This device has not granted access to this workspace.";
  }
  return new DeviceClientError({
    code,
    status: response.status,
    message,
  });
}
