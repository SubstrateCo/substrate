import { eventSubscriptionLimits } from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../schema";
import { freshDatabase } from "../../../testing/database/database";
import { disconnectExternalOAuth } from "../identity/oauth-connection";
import { externalAssistant } from "../inbox/test-support";
import { subscribeEvents } from "./subscriptions";
import { externalWakeChannels } from "./wake.schema";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { and, eq, isNull } from "drizzle-orm";

const limit = eventSubscriptionLimits.perAssistant;
type Action = "a" | "b" | "disconnect";

async function open() {
  const f = await freshDatabase();
  const { id } = await externalAssistant(f);
  const credential = { oauthConnectedAt: new Date(0) };
  await f.db
    .update(externalAssistants)
    .set(credential)
    .where(eq(externalAssistants.userAgentId, id));
  const subscribe = async (name: string) => {
    const { result } = await subscribeEvents(f.db, {
      assistantId: id,
      userId: "alice",
      credential,
      url: `https://example.com/${name}`,
      slot: "new",
      secretCiphertext: "sealed",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return result.refused ?? "saved";
  };
  for (let i = 1; i < limit; i++) await subscribe(String(i));
  return { f, id, subscribe };
}

type App = Awaited<ReturnType<typeof open>>;
async function act({ f, id, subscribe }: App, action: Action) {
  if (action !== "disconnect") return subscribe(action);
  await disconnectExternalOAuth(f.db, { assistantId: id, organizationId: f.orgA, userId: "alice" });
  return "disconnected";
}

const callbacks = host({
  open,
  act,
  round: (app: App, actions: Action[]) => Promise.all(actions.map((action) => act(app, action))),
  async observe({ f, id }: App) {
    const rows = await f.db
      .select({ url: externalWakeChannels.url })
      .from(externalWakeChannels)
      .where(and(eq(externalWakeChannels.assistantId, id), isNull(externalWakeChannels.endedAt)));
    return rows.map((row) => row.url).sort();
  },
});

type State = { disconnected: boolean; registered: boolean };
export default test<Action, State, { callbacks: typeof callbacks }>({
  id: "external-callback-admission",
  hosts: { callbacks },
  concurrency: 2,
  maxSteps: 6,
  state: () => ({ disconnected: false, registered: false }),
  choices: () => [choice<Action>("a"), choice<Action>("b"), choice<Action>("disconnect")],
  act(w, action) {
    w.hosts.callbacks.send(action);
  },
  reply(w, sent) {
    if (sent.action === "disconnect") w.state.disconnected = true;
    else w.state.registered = true;
  },
  check({ snapshots, state }) {
    const urls = snapshots.callbacks;
    const occupied = state.registered ? limit : limit - 1;
    const expected = state.disconnected ? 0 : occupied;
    assert(urls.length === expected && new Set(urls).size === expected, "one slot, no revival");
  },
});
