import { createContext, useContext } from "react";

export type PagePane = "sidebar" | "content" | "aside";

export type PageLayoutContextValue = {
  id: string;
  depth: number;
  mobileView?: Exclude<PagePane, "aside">;
  /** Returns a phone from the content to the sidebar list. */
  onMobileBack?: () => void;
  hasAside: boolean;
  asideCovers: boolean;
  setHasAside: (hasAside: boolean) => void;
  registerPane: (pane: PagePane, element: HTMLDivElement | null) => void;
  /** The phone section bar's action slot, where the content can place its own tools. */
  mobileActions: HTMLElement | null;
  setMobileActions: (element: HTMLElement | null) => void;
};

export const PageLayoutContext = createContext<PageLayoutContextValue | null>(null);

export function usePageLayout(component: string) {
  const context = useContext(PageLayoutContext);
  if (!context) throw new Error(`${component} must be rendered inside a PageLayout.`);
  return context;
}

export function usePageAsideCovers() {
  return usePageLayout("usePageAsideCovers").asideCovers;
}

/** Whether the page shows a phone section bar that can hold the content's tools. */
export function usePageMobileSectionActions() {
  return Boolean(useContext(PageLayoutContext)?.mobileActions);
}

export function pagePanelId(layoutId: string, pane: PagePane) {
  return `${layoutId}-${pane}`;
}
