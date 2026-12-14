import { createContext } from "react";

export const ThemeContext = createContext<{ resolvedTheme: "light" | "dark" }>({
  resolvedTheme: "light",
});
