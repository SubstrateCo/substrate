import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { prepareWorkspaceReturn } from "./workspace-return";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "switch" | "start" | "finish" };
const user = "user";
const history = (org: string) => queryKeys.messages(org, "conversation");

function open() {
  const client = new QueryClient();
  client.setQueryData(queryKeys.organizations, ["a", "b"]);
  for (const org of ["a", "b"]) client.setQueryData(queryKeys.sidebarSections(org), org);
  return { client, active: "a" };
}

type App = ReturnType<typeof open> & {
  pending?: { org: string; finish: () => Promise<void>; retired: boolean };
};

const renderer = host({
  open,
  async act(app: App, action: Action) {
    const { client, active } = app;
    if (action.op === "start") {
      const response = Promise.withResolvers<string>();
      const read = client
        .query({
          queryKey: history(active),
          queryFn: () => response.promise,
          staleTime: 0,
        })
        .catch(() => {});
      app.pending = {
        org: active,
        retired: false,
        async finish() {
          response.resolve("previous visit");
          await read;
        },
      };
    } else if (action.op === "finish") {
      const pending = app.pending!;
      await pending.finish();
      const value = client.getQueryData(history(pending.org));
      if (pending.retired) assert(value === undefined, "ignore-late-read");
      else assert(value === "previous visit", "keep-uninterrupted-read");
      app.pending = undefined;
    } else {
      const next = active === "a" ? "b" : "a";
      const mail = queryKeys.mail(user, next);
      client.setQueryData(mail, "private");
      client.setQueryData(queryKeys.conversationList(next), ["revoked"]);
      const previous = client.getQueryData(history(active));
      await prepareWorkspaceReturn(client, next, user);
      if (app.pending?.org === next) app.pending.retired = true;
      assert(client.getQueryData(mail) === undefined, "retire-user-scoped-records");
      assert(client.getQueryData(queryKeys.conversationList(next)) === undefined, "hide-revoked");
      assert(client.getQueryData(history(next)) === undefined, "reauthorize-history");
      assert(client.getQueryData(history(active)) === previous, "leave-source-intact");
      const sections = client.getQueryState(queryKeys.sidebarSections(next));
      assert(sections?.data === next && sections.isInvalidated, "warm-sections-refresh-on-mount");
      assert(client.getQueryData(queryKeys.organizations) !== undefined, "reuse-workspace-list");
      app.active = next;
    }
    return null;
  },
  observe: (app: App) => ({ pending: !!app.pending }),
  async close(app: App) {
    await app.pending?.finish();
    app.client.clear();
  },
});

export default test<Action, Record<string, never>, { renderer: typeof renderer }>({
  id: "workspace-return",
  maxSteps: 9,
  hosts: { renderer },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    return [
      choice<Action>({ op: "switch" }),
      choice<Action>({ op: w.snapshots.renderer.pending ? "finish" : "start" }),
    ];
  },
  act(w, action) {
    w.hosts.renderer.send(action);
  },
});
