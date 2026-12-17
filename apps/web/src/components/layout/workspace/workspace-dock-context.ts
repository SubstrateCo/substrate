import { createContext, useContext } from "react";

export const DockObstacle = createContext<
  (element: HTMLElement | null) => (() => void) | undefined
>(() => undefined);
export const DockBottom = createContext(16);

export const useWorkspaceDockObstacle = () => useContext(DockObstacle);
export const useWorkspaceDockBottom = () => useContext(DockBottom);
