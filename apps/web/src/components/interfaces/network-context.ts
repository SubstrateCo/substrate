import { createContext } from "react";

/** The saved interface's host policy, never a value supplied by a component prop or binding. */
export const InterfaceNetworkContext = createContext<readonly string[]>([]);
