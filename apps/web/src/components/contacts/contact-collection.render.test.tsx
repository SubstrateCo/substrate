import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ContactKind } from "./records/record-kinds";
import { TooltipProvider } from "@/components/ui/tooltip";
import { queryKeys } from "@/queries/keys";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: React.ReactNode }) => <a href="/contacts">{children}</a>,
  useNavigate: () => mock(),
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
const { ContactCollection } = await import("./contact-collection");
const { RecordList } = await import("./records/collection/record-list");

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateWindow");
});

test("only large vertical wheel steps on Mac desktop move the list synchronously", () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const view = (
    <QueryClientProvider client={client}>
      <RecordList kind="companies" rows={[{ entityId: "a", name: "Arbor" }]} />
    </QueryClientProvider>
  );
  const mount = () => {
    const screen = render(view);
    const list = screen.getByLabelText("Companies");
    Object.defineProperty(list, "clientHeight", { value: 500 });
    const wheel = (input: WheelEventInit) => {
      const event = new WheelEvent("wheel", { cancelable: true, ...input });
      // happy-dom's WheelEvent constructor omits mouse modifiers.
      if (input.ctrlKey) Object.defineProperty(event, "ctrlKey", { value: true });
      list.dispatchEvent(event);
      return event.defaultPrevented;
    };
    return { list, wheel, unmount: screen.unmount };
  };

  const web = mount();
  expect(web.wheel({ deltaY: 460 })).toBe(false);
  web.unmount();

  Object.defineProperty(window, "substrateWindow", {
    configurable: true,
    value: { platform: "darwin" },
  });
  const { list, wheel } = mount();
  expect(wheel({ deltaY: 460 })).toBe(true);
  expect(list.scrollTop).toBe(460);
  expect(wheel({ deltaY: 60 })).toBe(false);
  expect(wheel({ deltaY: 460, ctrlKey: true })).toBe(false);
  expect(wheel({ deltaY: 460, deltaX: 12 })).toBe(false);
  expect(wheel({ deltaY: 460, deltaMode: WheelEvent.DOM_DELTA_LINE })).toBe(false);
  expect(wheel({ deltaY: -300 })).toBe(true);
  expect(list.scrollTop).toBe(160);
});

test("switching between contacts and companies stops observing the previous list", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, enabled: false } },
  });
  const contacts = [...queryKeys.contacts("org"), "list", "", false, ""];
  const companies = [...queryKeys.contacts("org"), "companies", "", false, ""];
  client.setQueryData(contacts, []);
  client.setQueryData(companies, []);
  const view = (kind: ContactKind) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ContactCollection kind={kind} filters={{}} onFiltersChange={mock()} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const screen = render(view("contacts"));
  expect(client.getQueryCache().find({ queryKey: contacts })?.getObserversCount()).toBe(1);
  expect(client.getQueryCache().find({ queryKey: companies })?.getObserversCount()).toBe(0);
  screen.rerender(view("companies"));
  expect(client.getQueryCache().find({ queryKey: companies })?.getObserversCount()).toBe(1);
  expect(client.getQueryCache().find({ queryKey: contacts })?.getObserversCount()).toBe(0);
});
