import {
  alertSummary,
  pushKind,
  pushPayload,
  trackedPush,
  type AlertCounts,
  type PushPayload,
  type TrackedPush,
} from "@substrate/contracts/notifications/push";

import { z } from "zod";

const batchWindow = 10_000;
const member = z.object({
  id: z.uuid(),
  kind: pushKind,
  tag: z.string(),
  workspace: z.string().nullable(),
});
const notificationData = z.object({
  url: z.string(),
  batch: z.object({ members: z.array(member).min(1), updatedAt: z.number() }),
});
type Member = z.output<typeof member>;
type Resolve = (ids: string[]) => Promise<TrackedPush[] | null>;

export function readPush(
  data: Pick<PushMessageData, "json"> | null,
  appURL: (url: string) => string,
): PushPayload {
  let value: unknown;
  try {
    value = data?.json();
  } catch {
    // Malformed JSON uses the same feed notification as a missing payload.
  }
  const parsed = pushPayload.safeParse(value);
  if (!parsed.success)
    return {
      title: "Substrate",
      body: "Open Substrate to see it.",
      url: appURL("/notifications"),
      tag: "feed",
    };
  return { ...parsed.data, url: appURL(parsed.data.url) };
}

interface VisibleNotification {
  tag: string;
  title: string;
  body: string;
  data: unknown;
  close(): void;
}

function reference({ id, kind, tag, url }: TrackedPush): Member {
  return {
    id,
    kind,
    tag,
    workspace: URL.parse(url, "https://substrate.invalid")?.searchParams.get("workspaceId") ?? null,
  };
}

function presentation(members: Member[], latest: TrackedPush) {
  const counts: AlertCounts = {};
  for (const { kind } of members) counts[kind] = (counts[kind] ?? 0) + 1;
  const sameGroup = members.every((item) => item.tag === latest.tag);
  const workspace = members[0]!.workspace;
  const feed =
    workspace && members.every((item) => item.workspace === workspace)
      ? `/notifications?workspaceId=${encodeURIComponent(workspace)}`
      : "/notifications";
  const summary = latest.kind === "agent" ? "substrate:agents" : "substrate:summary";
  const { title, body } = members.length > 1 ? alertSummary(counts, latest) : latest;
  return { title, body, tag: sameGroup ? latest.tag : summary, url: sameGroup ? latest.url : feed };
}

/** Keep references, not a history of private previews, on the visible notification. */
export function createPushNotifications(
  registration: {
    getNotifications(): Promise<VisibleNotification[]>;
    showNotification(
      title: string,
      options: NotificationOptions & { renotify: boolean },
    ): Promise<void>;
  },
  now = Date.now,
) {
  let work = Promise.resolve();
  function enqueue(run: () => Promise<void>) {
    const next = work.then(run);
    work = next.catch(() => {});
    return next;
  }
  async function visible() {
    return (await registration.getNotifications()).flatMap((notification) => {
      const data = notificationData.safeParse(notification.data);
      return data.success ? [{ notification, ...data.data.batch, url: data.data.url }] : [];
    });
  }
  function display(
    text: Pick<PushPayload, "title" | "body" | "tag" | "url">,
    silent: boolean,
    updatedAt: number,
    members?: Member[],
  ) {
    return registration.showNotification(text.title, {
      body: text.body,
      tag: text.tag,
      silent,
      renotify: !silent,
      icon: "/pwa-192x192.png",
      badge: "/notification-badge.png",
      data: { url: text.url, batch: members ? { members, updatedAt } : undefined },
    });
  }
  async function show(payload: PushPayload) {
    const at = now();
    const parsed = trackedPush.safeParse(payload);
    if (!parsed.success) return display(payload, false, at);
    const latest = parsed.data;
    const current = await visible().catch(() => []);
    const recent = current.filter(
      ({ members, updatedAt }) =>
        (members[0]!.kind === "agent") === (latest.kind === "agent") &&
        at >= updatedAt &&
        at - updatedAt < batchWindow,
    );
    const members = recent.flatMap((item) => item.members).filter((item) => item.id !== latest.id);
    members.push(reference(latest));
    const text = presentation(members, latest);
    await display(text, recent.length > 0, at, members);
    for (const { notification } of recent) if (notification.tag !== text.tag) notification.close();
  }
  async function reconcile(resolve: Resolve) {
    await work;
    const before = await visible();
    const ids = [...new Set(before.flatMap(({ members }) => members.map((item) => item.id)))];
    if (!ids.length) return;
    const remaining = new Map<string, TrackedPush>();
    for (let i = 0; i < ids.length; i += 100) {
      const rows = await resolve(ids.slice(i, i + 100));
      if (!rows) return;
      for (const row of rows) remaining.set(row.id, row);
    }
    // Keep network waits outside the display queue so a new push can always alert immediately.
    await enqueue(() => apply(before, remaining));
  }
  async function apply(
    before: Awaited<ReturnType<typeof visible>>,
    remaining: Map<string, TrackedPush>,
  ) {
    // A click or a swipe during the request must not bring the notification back.
    const byTag = Map.groupBy(await visible(), ({ notification }) => notification.tag);
    for (const { notification, members, updatedAt, url } of before) {
      const live = byTag
        .get(notification.tag)
        ?.find(
          (item) =>
            item.updatedAt === updatedAt &&
            item.members.length === members.length &&
            item.members.every(({ id }, index) => members[index]?.id === id),
        );
      if (!live) continue;
      const rows = members.flatMap(({ id }) => remaining.get(id) ?? []);
      const latest = rows.at(-1);
      if (!latest) {
        live.notification.close();
        continue;
      }
      const kept = rows.map(reference);
      const text = presentation(kept, latest);
      const samePreview = text.title === notification.title && text.body === notification.body;
      if (kept.length === members.length && samePreview && text.url === url) continue;
      await display({ ...text, tag: notification.tag }, true, updatedAt, kept);
    }
  }
  let syncing = Promise.resolve();
  return Object.assign((payload: PushPayload) => enqueue(() => show(payload)), {
    sync(resolve: Resolve) {
      const next = syncing.then(() => reconcile(resolve));
      syncing = next.catch(() => {});
      return next;
    },
  });
}
