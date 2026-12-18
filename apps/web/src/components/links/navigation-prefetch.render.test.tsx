import "@/components/test-support";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import type { Conversation } from "@/lib/messaging/conversations";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test, vi } from "bun:test";
import { z } from "zod";

const reads: string[] = [];
const aborted: string[] = [];
let hold = false;
const tasksApi = { ...(await import("@/api/tasks/requests")) };
await mock.module("@/api/tasks/requests", () => ({
  ...tasksApi,
  listProjects: async () => [],
  getProject: async ({ signal }: { signal: AbortSignal }) => {
    reads.push("project");
    if (hold) {
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          aborted.push("project");
          reject(new Error("aborted"));
        });
      });
    }
    return { project: { entityId: "other" }, tasks: [] };
  },
  getTask: async ({ data, signal }: { data: { taskEntityId: string }; signal: AbortSignal }) => {
    reads.push(data.taskEntityId);
    if (hold) {
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          aborted.push(data.taskEntityId);
          reject(new Error("aborted"));
        });
      });
    }
    return { description: data.taskEntityId };
  },
}));
const messagingApi = { ...(await import("@/api/messaging/requests")) };
await mock.module("@/api/messaging/requests", () => ({
  ...messagingApi,
  listMessages: async ({ signal }: { signal: AbortSignal }) => {
    reads.push("conversation");
    if (hold) {
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          aborted.push("conversation");
          reject(new Error("aborted"));
        });
      });
    }
    return [];
  },
}));
const contactsApi = { ...(await import("@/api/contacts/requests")) };
await mock.module("@/api/contacts/requests", () => ({
  ...contactsApi,
  getContact: async () => {
    reads.push("contact");
    return { profile: { entityId: "contact" } };
  },
  getCompany: async () => {
    reads.push("company");
    return { company: { entityId: "company" } };
  },
}));
const crmApi = { ...(await import("@/api/crm/requests")) };
await mock.module("@/api/crm/requests", () => ({
  ...crmApi,
  getDeal: async () => {
    reads.push("deal");
    return { deal: { entityId: "deal" } };
  },
}));
const calendarApi = { ...(await import("@/api/calendar/requests")) };
await mock.module("@/api/calendar/requests", () => ({
  ...calendarApi,
  getCalendarEvent: async () => {
    reads.push("calendar_event");
    return { entityId: "calendar_event" };
  },
}));
const interactionsApi = { ...(await import("@/api/context/interactions")) };
await mock.module("@/api/context/interactions", () => ({
  ...interactionsApi,
  getInteractionRecord: async () => {
    reads.push("contact_interaction");
    return { entityId: "contact_interaction" };
  },
}));

const { PageLayout } = await import("@/components/layout/page-layout");
const { IntentLink } = await import("./intent-link");
const { ProjectSidebar } = await import("@/components/tasks/workspace/project-sidebar");
const { TaskOpenLink } = await import("@/components/tasks/task-open-link");
const { ConversationSidebar } =
  await import("@/components/messaging/conversations/sidebar/conversation-sidebar");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { messagesQueryOptions } = await import("@/queries/messaging/options");
const { projectQueryOptions } = await import("@/queries/tasks/options");
const { loadTasksRoute } = await import("@/queries/tasks/route");
const { contactOptions, companyOptions } = await import("@/queries/contacts/options");
const { dealOptions } = await import("@/queries/crm/options");
const { calendarEventOptions } = await import("@/queries/calendar/options");
const { interactionRecordOptions } = await import("@/queries/context/interactions");
const { contactLink, companyLink, crmLink } = await import("@/lib/navigation/record-links");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  reads.length = 0;
  aborted.length = 0;
  hold = false;
});

function conversation(id: string, joined: boolean): Conversation {
  return {
    id,
    organizationId: "org",
    kind: "channel",
    subjectEntityId: null,
    name: id,
    private: false,
    createdBy: "user",
    createdAt: "2026-12-07T09:00:00.000Z",
    subject: null,
    canPost: joined,
    archived: false,
    canArchive: false,
    organizations: [],
    partner: false,
    members: [],
    memberCount: 2,
    joined,
    sidebarSectionId: null,
    sidebarSortKey: null,
    sidebarHidden: false,
    canShare: false,
    canManage: false,
    canDelete: false,
  };
}

async function fixture(kind: "project" | "conversation") {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: false, gcTime: Infinity } },
  });
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: kind === "project" ? "/tasks" : "/messages",
    validateSearch: z.object({ taskId: z.string().optional() }),
    loaderDeps: ({ search }) => ({ taskId: search.taskId }),
    loader: ({ deps }) =>
      kind === "project"
        ? loadTasksRoute({ queryClient: client, organizationId: "org" }, deps.taskId)
        : undefined,
    component: () => (
      <PageLayout id="prefetch" aria-label="Prefetch">
        <TaskOpenLink task={{ entityId: "first-task", projectEntityId: "other" }}>
          First task
        </TaskOpenLink>
        <TaskOpenLink task={{ entityId: "second-task", projectEntityId: "other" }}>
          Second task
        </TaskOpenLink>
        {[
          { label: "Prevented task", onClick: (event: React.MouseEvent) => event.preventDefault() },
          { label: "New window task", target: "_blank" },
          { label: "Download task", download: true },
        ].map(({ label, ...props }) => (
          <IntentLink
            key={label}
            to="/tasks"
            search={{ workspaceId: "org", taskId: "first-task" }}
            intent={{ organizationId: "org", kind: "task", id: "first-task" }}
            {...props}
          >
            {label}
          </IntentLink>
        ))}
        <IntentLink
          {...contactLink("org", "contact")}
          intent={{ organizationId: "org", kind: "contact", id: "contact" }}
        >
          Contact
        </IntentLink>
        <IntentLink
          {...companyLink("org", "company")}
          intent={{ organizationId: "org", kind: "company", id: "company" }}
        >
          Company
        </IntentLink>
        <IntentLink
          {...crmLink("org", "deals", "deal")}
          intent={{ organizationId: "org", kind: "deal", id: "deal" }}
        >
          Deal
        </IntentLink>
        <IntentLink
          to="/tasks"
          intent={{ organizationId: "org", kind: "calendar_event", id: "calendar_event" }}
        >
          Calendar event
        </IntentLink>
        <IntentLink
          to="/tasks"
          intent={{ organizationId: "org", kind: "contact_interaction", id: "contact_interaction" }}
        >
          Contact interaction
        </IntentLink>
        {kind === "project" ? (
          <ProjectSidebar
            projects={["selected", "other", "inaccessible"].map((id) => ({
              entityId: id,
              name: id,
              description: "",
              taskLabels: [],
              level: id === "inaccessible" ? undefined : "view",
            }))}
            selectedId="selected"
            loading={false}
            onCreate={() => {}}
            onSelect={() => {}}
          />
        ) : (
          <ConversationSidebar
            conversations={[
              conversation("selected", true),
              conversation("other", true),
              conversation("inaccessible", false),
            ]}
            viewerId="user"
            selectedId="selected"
            state="ready"
            renderSectionActions={() => null}
            onCreateChannel={() => {}}
            onSelect={() => {}}
            conversationLink={(id) => ({
              to: "/messages",
              search: { workspaceId: "org", conversationId: id },
            })}
            organizer={{
              sections: [],
              onMove: () => {},
              onPlace: () => {},
              onCreate: () => {},
              onRename: () => {},
              onDelete: () => {},
              onReorder: () => {},
              onHide: () => {},
              onRemoved: () => {},
            }}
          />
        )}
      </PageLayout>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [kind === "project" ? "/tasks" : "/messages"] }),
    defaultPreload: "intent",
  });
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </WorkspaceScopeContext>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(view.queryByRole("link", { name: "other" })).not.toBeNull());
  vi.useFakeTimers();
  return {
    client,
    view,
    other: view.getByRole("link", { name: "other" }),
    close() {
      view.unmount();
      client.clear();
    },
  };
}

test("project and task navigation share a two-read budget and cancel abandoned task reads", async () => {
  const f = await fixture("project");
  try {
    hold = true;
    fireEvent.focus(f.other);
    await act(() => advanceTimersAsync(150, 150));
    const first = f.view.getByRole("link", { name: "First task" });
    const second = f.view.getByRole("link", { name: "Second task" });
    fireEvent.focus(first);
    await act(() => advanceTimersAsync(150, 150));
    fireEvent.focus(second);
    await act(() => advanceTimersAsync(150, 150));
    expect(reads).toEqual(["project", "first-task"]);
    fireEvent.blur(first);
    await act(() => advanceTimersAsync());
    expect(aborted).toEqual(["first-task"]);
    fireEvent.blur(second);
    fireEvent.focus(second);
    await act(() => advanceTimersAsync(150, 150));
    expect(reads).toEqual(["project", "first-task", "second-task"]);
  } finally {
    f.close();
  }
});

test("new-window and download links stay outside the speculative read budget", async () => {
  const f = await fixture("project");
  try {
    for (const name of ["New window task", "Download task"]) {
      const link = f.view.getByRole("link", { name });
      fireEvent.focus(link);
      fireEvent.mouseEnter(link);
      await act(() => advanceTimersAsync(150, 150));
      fireEvent.blur(link);
      fireEvent.mouseLeave(link);
    }
    expect(reads).toEqual([]);
  } finally {
    f.close();
  }
});

for (const name of ["First task", "Prevented task"]) {
  test(`${name}: modified or prevented clicks do not adopt an abandoned speculative read`, async () => {
    const f = await fixture("project");
    try {
      hold = true;
      const link = f.view.getByRole("link", { name });
      fireEvent.focus(link);
      await act(() => advanceTimersAsync(150, 150));
      expect(reads).toEqual(["first-task"]);
      fireEvent.click(link, { ctrlKey: name === "First task" });
      fireEvent.blur(link);
      await act(() => advanceTimersAsync());
      expect(aborted).toEqual(["first-task"]);
    } finally {
      f.close();
    }
  });
}

for (const [kind, label] of [
  ["contact", "Contact"],
  ["company", "Company"],
  ["deal", "Deal"],
  ["calendar_event", "Calendar event"],
  ["contact_interaction", "Contact interaction"],
] as const) {
  test(`${kind} navigation intent warms only its opening query and a warm revisit reads nothing`, async () => {
    const f = await fixture("project");
    try {
      const link = f.view.getByRole("link", { name: label });
      fireEvent.focus(link);
      await act(() => advanceTimersAsync(150, 150));
      expect(reads).toEqual([kind]);
      if (kind === "contact") {
        expect((await f.client.query(contactOptions("org", kind))).profile.entityId).toBe(kind);
      } else if (kind === "company") {
        expect((await f.client.query(companyOptions("org", kind))).company.entityId).toBe(kind);
      } else if (kind === "deal") {
        expect((await f.client.query(dealOptions("org", kind))).deal.entityId).toBe(kind);
      } else if (kind === "calendar_event") {
        expect(await f.client.query(calendarEventOptions("org", kind))).toMatchObject({
          entityId: kind,
        });
      } else {
        expect(await f.client.query(interactionRecordOptions("org", kind))).toMatchObject({
          entityId: kind,
        });
      }
      fireEvent.blur(link);
      fireEvent.mouseEnter(link);
      await act(() => advanceTimersAsync(150, 150));
      expect(reads).toEqual([kind]);
    } finally {
      f.close();
    }
  });
}

for (const kind of ["project", "conversation"] as const) {
  test(`${kind} navigation intent: sustained focus warms the actual opening query with one read, excluding selected and unresolved access`, async () => {
    const f = await fixture(kind);
    try {
      for (const name of ["selected", "inaccessible"]) {
        const link = f.view.getByRole("link", { name });
        fireEvent.mouseEnter(link);
        fireEvent.focus(link);
        await act(() => advanceTimersAsync(150, 150));
        fireEvent.mouseLeave(link);
        fireEvent.blur(link);
      }
      expect(reads).toEqual([]);
      fireEvent.focus(f.other);
      await act(() => advanceTimersAsync(150, 150));
      expect(reads).toEqual([kind]);
      // Opening consumes the exact same existing query options.
      if (kind === "project") {
        expect((await f.client.query(projectQueryOptions("org", "other"))).project.entityId).toBe(
          "other",
        );
      } else {
        expect(await f.client.query(messagesQueryOptions("org", "other"))).toEqual([]);
      }
      fireEvent.blur(f.other);
      fireEvent.mouseEnter(f.other);
      await act(() => advanceTimersAsync(150, 150));
      expect(reads).toEqual([kind]);
    } finally {
      f.close();
    }
  });

  test(`${kind} navigation intent: fast sweep reads nothing and losing both hover and focus aborts its one request`, async () => {
    const f = await fixture(kind);
    try {
      fireEvent.mouseEnter(f.other);
      await act(() => advanceTimersAsync(20, 20));
      fireEvent.mouseLeave(f.other);
      await act(() => advanceTimersAsync(150, 150));
      expect(reads).toEqual([]);
      hold = true;
      fireEvent.mouseEnter(f.other);
      await act(() => advanceTimersAsync(150, 150));
      expect(reads).toEqual([kind]);
      fireEvent.focus(f.other);
      fireEvent.mouseLeave(f.other);
      expect(aborted).toEqual([]);
      fireEvent.blur(f.other);
      await act(() => advanceTimersAsync());
      expect(aborted).toEqual([kind]);
    } finally {
      f.close();
    }
  });
}
