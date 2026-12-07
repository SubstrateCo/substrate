import type { ReactNode } from "react";

import { authClient } from "@/api/auth-client";
import { LoadingScreen } from "@/components/layout/loading-screen";
import { useAuthNavigation } from "@/features/auth/use-auth-navigation";
import { asHref } from "@/features/workspace/routes";
import { Redirect } from "expo-router";

/**
 * A page for people who are not signed in. A verified, signed-in person continues to where the
 * page was taking them, as the web's guest routes redirect.
 */
export function GuestRoute({ children }: { children: ReactNode }) {
  const session = authClient.useSession();
  const { destination } = useAuthNavigation();
  if (session.isPending) return <LoadingScreen label="Checking your session." />;
  if (session.data?.user.emailVerified) return <Redirect href={asHref(destination)} />;
  return children;
}
