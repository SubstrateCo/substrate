import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import * as sidebarApi from "@/api/messaging/sidebar";
import { queryKeys } from "@/queries/keys";
import { useSidebarSectionActions } from "@/queries/messaging/sidebar";
import { act, renderHook } from "@testing-library/react";
import { expect, spyOn, test } from "bun:test";

for (const sectionId of ["current", "different", null]) {
  test(`moving to section ${sectionId} clears the old position only when the section changes`, async () => {
    const client = new QueryClient();
    const queryKey = queryKeys.conversationList("org");
    const conversation = {
      id: "conversation",
      sidebarSectionId: "current",
      sidebarSortKey: "position",
    };
    const other = { id: "other", sidebarSectionId: "current", sidebarSortKey: "other-position" };
    client.setQueryData(queryKey, [conversation, other]);
    const response =
      Promise.withResolvers<Awaited<ReturnType<typeof sidebarApi.moveToSidebarSection>>>();
    const move = spyOn(sidebarApi, "moveToSidebarSection").mockImplementation(
      () => response.promise,
    );
    const view = renderHook(() => useSidebarSectionActions("org"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    let sent: Promise<unknown> | undefined;
    try {
      await act(async () => {
        sent = view.result.current.move
          .mutateAsync({ conversationId: "conversation", sectionId })
          .catch(() => {});
      });
      expect(client.getQueryData(queryKey)).toEqual([
        {
          ...conversation,
          sidebarSectionId: sectionId,
          sidebarSortKey: sectionId === "current" ? "position" : null,
        },
        other,
      ]);
    } finally {
      await act(async () => {
        response.reject(new Error("Cancelled test request"));
        await sent;
      });
      view.unmount();
      move.mockRestore();
      client.clear();
    }
  });
}
