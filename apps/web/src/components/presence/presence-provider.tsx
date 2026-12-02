import { useQueryClient } from "@tanstack/react-query";

import { useMemo, type ReactNode } from "react";

import { PresenceContext } from "./presence-context";
import { createPresenceSubscription } from "@/queries/presence/subscription";

export function PresenceProvider({
  organizationId,
  children,
}: {
  organizationId: string;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const value = useMemo(
    () => ({
      organizationId,
      subscription: createPresenceSubscription({ queryClient, organizationId }),
    }),
    [organizationId, queryClient],
  );
  return <PresenceContext value={value}>{children}</PresenceContext>;
}
