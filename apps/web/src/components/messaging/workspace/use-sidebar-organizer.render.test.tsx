import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { act, renderHook } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { useSidebarOrganizer } = await import("./use-sidebar-organizer");
const { sidebarSectionsOptions } = await import("@/queries/messaging/sidebar");

test("changing the removal handler keeps the organizer stable and calls the latest handler", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryData(sidebarSectionsOptions("org").queryKey, []);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const previous = mock(() => {});
  const current = mock(() => {});
  const view = renderHook(({ onRemoved }) => useSidebarOrganizer("org", onRemoved), {
    wrapper,
    initialProps: { onRemoved: previous },
  });
  const organizer = view.result.current.organizer;

  view.rerender({ onRemoved: current });
  expect(view.result.current.organizer).toBe(organizer);
  await act(async () => organizer.onRemoved("conversation"));
  expect(previous).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledWith("conversation");
  view.unmount();
  client.clear();
});
