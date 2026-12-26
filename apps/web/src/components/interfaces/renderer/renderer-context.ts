import { createContext, useContext } from "react";

export type InterfaceSelection = {
  id: string;
  label: string;
  detail?: string;
};

export type InterfaceRendererState = {
  selected: InterfaceSelection | null;
  select: (item: InterfaceSelection | null) => void;
  filters: Record<string, string>;
  setFilter: (filterKey: string, value: string) => void;
};

export const InterfaceRendererContext = createContext<InterfaceRendererState>({
  selected: null,
  select: () => undefined,
  filters: {},
  setFilter: () => undefined,
});

export function useInterfaceRendererContext() {
  return useContext(InterfaceRendererContext);
}
