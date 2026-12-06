import { createContext } from "react";

/** The workspace shell's notice layer. Notices in it float over the page and never push it. */
export const FloatingNoticeContext = createContext<HTMLElement | null>(null);
