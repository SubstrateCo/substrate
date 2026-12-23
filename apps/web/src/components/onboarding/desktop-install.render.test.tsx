import "@/components/test-support";
import type { ReactNode } from "react";

import { afterEach, expect, mock, test } from "bun:test";

const { cleanup, render } = await import("@testing-library/react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const media = await import("@/hooks/media/use-media-query");
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useMinWidth: () => false,
}));
await mock.module("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/messages">{children}</a>,
}));
const { DesktopInstall } = await import("./desktop-install");
const { queryKeys } = await import("@/queries/keys");
const userAgent = Object.getOwnPropertyDescriptor(navigator, "userAgent");
const maxTouchPoints = Object.getOwnPropertyDescriptor(navigator, "maxTouchPoints");

afterEach(() => {
  cleanup();
  for (const [key, descriptor] of [
    ["userAgent", userAgent],
    ["maxTouchPoints", maxTouchPoints],
  ] as const) {
    if (descriptor) Object.defineProperty(navigator, key, descriptor);
    else Reflect.deleteProperty(navigator, key);
  }
});

test("a narrow Windows browser keeps desktop installation as its primary guidance", () => {
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  });
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 0 });
  const client = new QueryClient();
  client.setQueryData(queryKeys.desktopRelease, {
    windowsAvailable: true,
    macAvailable: false,
    macX64Available: false,
  });
  const view = render(
    <QueryClientProvider client={client}>
      <DesktopInstall destination="/messages" browserLink={{ to: "/messages" }} />
    </QueryClientProvider>,
  );
  expect(view.getByRole("heading", { name: "Get the desktop app" })).toBeDefined();
  expect(view.getByRole("link", { name: "Download for Windows" }).getAttribute("href")).toBe(
    "/desktop/download?platform=windows",
  );
});
