import type { Theme } from "@substrate/contracts/desktop/window-ipc";

import { preferences } from "@/lib/device-preferences";

type ColorScheme = Exclude<Theme, "system">;

let browserChromeSurface: "background" | "surface" = "background";

export function setBrowserChromeSurface(surface: typeof browserChromeSurface) {
  browserChromeSurface = surface;
  matchBrowserChrome();
  return () => {
    browserChromeSurface = "background";
    matchBrowserChrome();
  };
}

export function createThemeStore() {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const systemTheme = (): ColorScheme => (media.matches ? "dark" : "light");
  let snapshot = { theme: preferences.theme.read(), systemTheme: systemTheme() };
  const listeners = new Set<() => void>();

  function update(theme: Theme) {
    const system = systemTheme();
    if (snapshot.theme === theme && snapshot.systemTheme === system) return;
    snapshot = { theme, systemTheme: system };
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: () => snapshot,
    // oxlint-disable-next-line deslop/prefer-literal-union -- This boundary validates string values supplied by UI controls.
    setTheme: (theme: string) => {
      if (theme !== "light" && theme !== "dark" && theme !== "system") return;
      preferences.theme.write(theme);
      update(theme);
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      const onMediaChange = () => update(snapshot.theme);
      const unsubscribeStored = preferences.theme.subscribe(() => update(preferences.theme.read()));
      media.addEventListener("change", onMediaChange);
      onMediaChange();
      return () => {
        listeners.delete(listener);
        media.removeEventListener("change", onMediaChange);
        unsubscribeStored();
      };
    },
  };
}

export function applyTheme(theme: ColorScheme) {
  const root = document.documentElement;
  if (root.classList.contains(theme) && root.style.colorScheme === theme) return;
  const transitions = document.createElement("style");
  transitions.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.append(transitions);
  root.classList.remove("light", "dark");
  root.classList.add(theme);
  root.style.colorScheme = theme;
  // Flush the theme change while transitions are disabled.
  // oxlint-disable-next-line no-unused-expressions -- Reading computed style forces the theme change to flush.
  window.getComputedStyle(document.body).opacity;
  window.setTimeout(() => transitions.remove(), 1);
  matchBrowserChrome();
}

/**
 * Phone browsers and installed apps paint the status and navigation bars with `theme-color`.
 * Match it to the active shell surface, so the bars blend with the chosen theme.
 */
function matchBrowserChrome() {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (!metas.length) return;
  // Some browsers accept only sRGB colors here. A canvas converts the token's OKLCH value.
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return;
  const style = window.getComputedStyle(document.body);
  context.fillStyle =
    browserChromeSurface === "surface"
      ? style.getPropertyValue("--surface")
      : style.backgroundColor;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  const color = `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  for (const meta of metas) meta.content = color;
}
