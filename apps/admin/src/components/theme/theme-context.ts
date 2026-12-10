import { createContext, useContext } from "react";

export const ThemeContext = createContext<{ resolvedTheme: "light" | "dark" }>({
  resolvedTheme: "light",
});

export function useTheme() {
  return useContext(ThemeContext);
}
