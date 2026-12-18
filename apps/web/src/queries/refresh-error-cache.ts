import { ApiError, NetworkError } from "@substrate/contracts/http-result";

import { MutationCache, QueryCache } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { AuthError } from "@/api/auth/error";
import { toast } from "sonner";

interface QueryMeta extends Record<string, string | undefined> {
  refreshError?: string;
}

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: QueryMeta;
  }
}

function formatMutationError(error: Error, fallback: string): string {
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

export function createMutationErrorCache(notifier: Pick<typeof toast, "error"> = toast) {
  return new MutationCache({
    onError: (error, _variables, _onMutateResult, mutation) => {
      const fallback = mutation.meta?.errorMessage;
      if (!fallback) return;
      notifier.error(formatMutationError(error, fallback));
    },
  });
}

export function createRefreshErrorCache(notifier: Pick<typeof toast, "error" | "dismiss"> = toast) {
  const notified = new WeakSet<object>();
  return new QueryCache({
    onError: (error, query) => {
      const message = query.meta?.refreshError;
      if (!message) return;
      if (isAccessFailure(error)) {
        if (notified.delete(query)) notifier.dismiss(query.queryHash);
        return;
      }
      if (query.state.data === undefined) return;
      if (notified.has(query)) return;
      notified.add(query);
      notifier.error(message, {
        id: query.queryHash,
        description: "Your loaded content is still available.",
        action: {
          label: "Retry",
          onClick: () => {
            void query.fetch().catch(() => {});
          },
        },
      });
    },
    onSuccess: (_, query) => {
      if (!notified.delete(query)) return;
      notifier.dismiss(query.queryHash);
    },
  });
}
