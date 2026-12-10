import { useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";

import { ThemeContext } from "@/components/theme/theme-context";

const darkScheme = "(prefers-color-scheme: dark)";
const getTheme = () => (window.matchMedia(darkScheme).matches ? "dark" : "light");
const subscribe = (listener: () => void) => {
  const media = window.matchMedia(darkScheme);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const resolvedTheme = useSyncExternalStore(subscribe, getTheme);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
    document.documentElement.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);
  return <ThemeContext value={{ resolvedTheme }}>{children}</ThemeContext>;
}
