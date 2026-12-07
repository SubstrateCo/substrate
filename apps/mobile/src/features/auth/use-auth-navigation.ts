import { authDestination } from "./navigation";
import type { AuthContinuation, AuthMode } from "./types";
import { asHref } from "@/features/workspace/routes";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

const paths = {
  login: "/login",
  signup: "/signup",
  forgot: "/forgot-password",
  reset: "/reset-password",
  verify: "/verify-email",
} as const satisfies Record<AuthMode, string>;

/** Where the person goes once signed in: their invitation, the link they opened, or a workspace. */
export function signedInDestination({ destination, invitationId }: AuthContinuation) {
  const safe = authDestination(destination);
  if (safe) return safe;
  if (invitationId) return authDestination(`/accept-invitation/${invitationId}`) ?? "/";
  return "/";
}

/**
 * The continuation an auth route received, and moves between auth pages that keep it. A link to
 * another page pushes it, so Back returns; a finished step replaces the page.
 */
export function useAuthNavigation() {
  const params = useLocalSearchParams<{
    token?: string;
    email?: string;
    invitationId?: string;
    destination?: string;
    error?: string;
  }>();
  const continuation: AuthContinuation = {
    email: firstParam(params.email),
    destination: authDestination(firstParam(params.destination)),
    invitationId: firstParam(params.invitationId),
  };
  const destination = signedInDestination(continuation);
  const href = (mode: AuthMode, email?: string) => {
    const kept = {
      email,
      destination: continuation.destination,
      invitationId: continuation.invitationId,
    };
    const params: Record<string, string> = {};
    for (const [name, value] of Object.entries(kept)) if (value) params[name] = value;
    return { pathname: paths[mode], params };
  };
  return {
    continuation,
    /** Where the person goes once signed in. */
    destination,
    token: firstParam(params.token),
    error: firstParam(params.error),
    /** Whether sign-in leads on to a workspace invitation. */
    invitation: destination.startsWith("/accept-invitation/"),
    open: (mode: AuthMode, email?: string) => router.push(href(mode, email)),
    replace: (mode: AuthMode, email?: string) => router.replace(href(mode, email)),
    finish: () => router.replace(asHref(destination)),
  };
}
