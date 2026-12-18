import { createFileRoute, Outlet } from "@tanstack/react-router";

import { DesktopSignIn } from "@/components/auth/desktop/desktop-sign-in";
import { signedRequest } from "@/lib/auth/oauth-query";
import { electronQuery } from "@/lib/desktop/authorization-query";
import { isDesktop } from "@/lib/desktop/bridges";
import { redirectAuthenticatedSession } from "@/route-guards/auth";

export const Route = createFileRoute("/_public/_guest")({
  ssr: false,
  beforeLoad: async ({ context, search }) => {
    if (electronQuery(search)) return;
    // An assistant's app asked for a sign-in: signing in continues its authorization, never the
    // workspace or onboarding.
    if (signedRequest(search.oauth)) return;
    await redirectAuthenticatedSession(context.queryClient, search.redirect);
  },
  component: GuestLayout,
});

function GuestLayout() {
  const { redirect } = Route.useSearch();
  if (isDesktop()) return <DesktopSignIn redirect={redirect} />;
  return <Outlet />;
}
