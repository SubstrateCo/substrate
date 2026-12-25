import { createContext, useContext } from "react";

export const PersonCardContext = createContext<string | null>(null);

export function useHasPersonCard() {
  return useContext(PersonCardContext) !== null;
}
