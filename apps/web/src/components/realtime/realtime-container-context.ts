import { createContext, type RefCallback } from "react";

export const RealtimeContainerContext = createContext<RefCallback<HTMLDivElement> | undefined>(
  undefined,
);

export const RealtimeMessageContext = createContext<string | null | undefined>(undefined);
