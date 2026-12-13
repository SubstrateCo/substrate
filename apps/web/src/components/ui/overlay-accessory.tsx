import { createContext, useContext, type ReactNode } from "react";

const OverlayAccessoryContext = createContext<((draggable: boolean) => ReactNode) | null>(null);

export const OverlayAccessoryProvider = OverlayAccessoryContext.Provider;

export function OverlayAccessory({ draggable = false }: { draggable?: boolean }) {
  const renderAccessory = useContext(OverlayAccessoryContext);
  return renderAccessory?.(draggable) ?? null;
}
