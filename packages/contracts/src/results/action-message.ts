import { ApiError, NetworkError } from "./http-result.ts";

/** A failure whose server or auth code has words for people, such as `ApiError` or an auth error. */
type ExplainedFailure = Error & { status?: number; code?: string; userMessage?: string };

function explained(error: Error): error is ExplainedFailure {
  return error instanceof ApiError || ("userMessage" in error && "code" in error);
}

/** The message a person sees when an action fails; `fallback` covers unknown and server failures. */
export function actionErrorMessage(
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
  if (explained(error)) {
    if (error.status !== undefined && error.status >= 500) return fallback;
    return error.userMessage || fallback;
  }
  return fallback;
}
