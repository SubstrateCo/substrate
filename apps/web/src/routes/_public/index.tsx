import { createFileRoute, redirect } from "@tanstack/react-router";

import { WelcomeScreen } from "@/components/onboarding/welcome-screen";
import { isDesktop } from "@/lib/desktop/bridges";
import { redirectAuthenticatedSession } from "@/route-guards/auth";

export const Route = createFileRoute("/_public/")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    if (isDesktop()) throw redirect({ to: "/messages" });
    await redirectAuthenticatedSession(context.queryClient, "/messages");
  },
  component: WelcomeScreen,
});
