import { createContext } from "react";

export const ReplyTarget = createContext<((id: string) => void) | null>(null);
