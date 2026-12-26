import { previewOptions } from "@substrate/contracts/interfaces";

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { InterfaceRenderer } from "@/components/interfaces/renderer";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./styles/index.css";

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

// This entry has no router, session, API client or desktop bridge.
async function paint(encoded: string) {
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const { root, theme } = previewOptions.parse(JSON.parse(new TextDecoder().decode(bytes)));
  document.documentElement.classList.toggle("dark", theme === "dark");
  const main = document.getElementById("root")!;
  const view = createRoot(main);
  flushSync(() =>
    view.render(
      <TooltipProvider>
        <InterfaceRenderer root={root} />
      </TooltipProvider>,
    ),
  );
  await frame();
  await document.fonts.ready;
  await frame();
  await frame();
  if (!main.firstElementChild) throw new Error("Empty preview");
  const issues: string[] = [];
  if (main.scrollWidth > main.clientWidth + 1)
    issues.push("Content overflows the viewport. Wrap long rows or reduce columns.");
  if (main.scrollHeight > innerHeight)
    issues.push("Only the first viewport is visible. More content follows.");
  const clipped = Array.from(main.querySelectorAll<HTMLElement>("p,span,h2,h3,button")).some(
    (el) =>
      el.clientWidth > 0 &&
      el.scrollWidth > el.clientWidth + 1 &&
      getComputedStyle(el).overflowX === "hidden",
  );
  if (clipped) issues.push("Some text is clipped. Check long labels.");
  return { issues, contentHeight: main.scrollHeight };
}
Object.assign(window, { paintInterfacePreview: paint });
