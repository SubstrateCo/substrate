import { createContext } from "react";

import type { createPresenceSubscription } from "@/queries/presence/subscription";

type PresenceContextValue = {
  organizationId: string;
  subscription: ReturnType<typeof createPresenceSubscription>;
};

export const PresenceContext = createContext<PresenceContextValue | null>(null);
