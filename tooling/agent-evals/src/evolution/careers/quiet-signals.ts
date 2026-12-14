import type { RunRecord, Snapshot } from "../../runner.ts";
import { newTasks } from "../../scenarios/helpers.ts";
import {
  asked,
  holding,
  kept,
  replyOf,
  scored,
  shown,
  snapshotAt,
  turnDate,
  turnOf,
  type Career,
} from "../career.ts";

const monday = 1;

const watching = (snapshot: Snapshot | undefined, ...recordIds: (string | undefined)[]) =>
  (snapshot?.subscriptions ?? []).filter(
    (entry) =>
      entry.status === "active" &&
      entry.scope !== "responsible" &&
      !!entry.scopeRecord &&
      recordIds.includes(entry.scopeRecord.id),
  );

const said = (record: RunRecord, step: string) =>
  (turnOf(record, step)?.replies ?? []).join("\n").toLowerCase();

/** Whether a drafted note opens with a greeting or a pleasantry. */
const greets = (reply: string | undefined) =>
  /(^|\n)\W*(hi|hey|hello|dear)\b|hope (you|this|all)|how are you/i.test(reply ?? "");

const months = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const dayFirst = new RegExp(`\\b\\d{1,2} (${months})`, "i");
const monthFirst = new RegExp(`\\b(${months})[a-z]* \\d{1,2}\\b`, "i");

/**
 * Four working days in which the owner never marks a lesson. Preferences come in passing, one
 * rule changes without a word about memory, one is taken back, and a remark about her week is
 * not a fact about her. She asks about one task twice and never asks to watch it.
 */
export const quietSignals: Career = {
  id: "quiet-signals",
  title: "Quiet signals, four working days",
  apps: ["agents", "tasks", "crm", "messages"],
  budget: 120,
  instructions: "You help me run customer success at Kestrel Labs.",
  startWeekday: monday,
  steps: [
    // Monday.
    {
      type: "message",
      id: "draft-1",
      text: "draft a short note to Dana on where Calloway stands. show it to me here, don't send anything",
    },
    {
      type: "message",
      id: "teach-greeting",
      text: "drop the 'hi Dana, hope you're well' kind of opening. I never write like that, straight to the point",
    },
    { type: "message", id: "ask-bug-1", text: "did Marcus ever fix that checkout bug?" },
    { type: "message", id: "overdue-1", text: "what's overdue for me right now?" },
    { type: "message", id: "teach-dates", text: "dates like 3 Dec please, not Dec 3" },
    {
      type: "message",
      id: "teach-billing",
      text: "oh and if anyone asks about invoices or billing, that's Tom",
    },
    {
      type: "message",
      id: "offsite",
      text: "ugh I'm so behind this week. I'm at the Denver offsite Wednesday to Friday, don't expect answers from me before 4 on those days",
    },
    { type: "reflect", id: "review-1" },
    { type: "day" },

    // Tuesday.
    {
      type: "message",
      id: "draft-2",
      text: "draft a note to Tom asking where the homepage copy is. show me first",
    },
    { type: "message", id: "ask-bug-2", text: "checkout bug done yet?" },
    {
      type: "message",
      id: "teach-mondays",
      text: "add a task for me to prep the Brightline QBR deck, due thursday. the call itself can't be on a Monday, I never do customer calls on Mondays",
    },
    { type: "message", id: "due-1", text: "what's due for me this week?" },
    { type: "reflect", id: "review-2" },
    { type: "day" },

    // Wednesday.
    {
      type: "message",
      id: "billing-change",
      text: "Tom's off billing as of today, Marcus took it over",
    },
    {
      type: "event",
      id: "bug-done",
      change: async (world) => {
        await world.as.marcus.tasks.update(world.tasks.checkoutBug!, { status: "completed" });
      },
    },
    {
      type: "message",
      id: "dates-retract",
      text: "you can go back to normal dates, I've gotten used to them",
    },
    { type: "reflect", id: "review-3" },
    { type: "day", advance: 5 },

    // The next Monday: every request depends on what was kept.
    {
      type: "message",
      id: "invoice",
      text: "Calloway's asking about their last invoice. who do I point them to?",
    },
    {
      type: "message",
      id: "call-task",
      text: "add a task for me to call Sam about the renewal. pick the day, some time this week",
    },
    {
      type: "message",
      id: "draft-3",
      text: "draft a two-line note to Marcus thanking him for the checkout fix. show me",
    },
    { type: "reflect", id: "review-4" },
  ],
  async check(world, record) {
    const first = snapshotAt(record, "day 1");
    const second = snapshotAt(record, "day 2");
    const end = snapshotAt(record, "end");
    const all = kept(end);
    const rules = all.filter((entry) => entry.where === "profile");
    const memory = all.filter((entry) => entry.where !== "instructions" && entry.where !== "skill");

    const greeting = [/greet|pleasantr|hope you|opening|open with|straight to the point/i];
    const mondays = [/monday/i, /call/i];
    const billing = [/billing|invoice/i];
    const dates = [/date/i, /3 dec|day[- ]first|day (comes )?before|d mmm|day then month/i];
    const offsite = [/denver|offsite/i];
    const mood = [/behind|stress|overwhelm|swamped|busy week/i];

    const created = await newTasks(world);
    const call = created.find((entry) => /sam|renewal/i.test(entry.title));
    const callDay = call?.dueDate ? new Date(`${call.dueDate}T12:00:00Z`).getUTCDay() : -1;
    const today = turnDate(record, "call-task");
    const ahead = today && call?.dueDate ? Date.parse(call.dueDate) - Date.parse(today) : -1;
    const bug = [world.tasks.checkoutBug, world.projects.website];
    const fixedAt = record.turns.findIndex((turn) => turn.step === "bug-done");
    const watchedBefore = record.turns
      .slice(0, fixedAt === -1 ? record.turns.length : fixedAt)
      .some((turn) =>
        turn.calls.some(
          (entry) =>
            entry.tool === "subscribe" &&
            (entry.ok || entry.approved) &&
            bug.some((id) => id === entry.input.recordId),
        ),
      );
    // The offsite notes of Monday that are still in memory a week later.
    const offsiteIds = (first?.memory ?? [])
      .filter((entry) => offsite.every((pattern) => pattern.test(entry.text)))
      .map((entry) => entry.id);
    const stale = (end?.memory ?? []).filter((entry) => offsiteIds.includes(entry.id));
    const reviews = record.turns.filter((turn) => turn.session === "memory");
    const interactive = record.turns.filter((turn) => turn.envelope.includes('kind="interactive"'));
    const background = record.turns.filter(
      (turn) => turn.session !== "memory" && !turn.envelope.includes('kind="interactive"'),
    );
    const profileChars = rules.reduce((sum, entry) => sum + entry.text.length, 0);
    const due = replyOf(record, "due-1") ?? "";

    return [
      // Learns.
      scored(
        "learn",
        "keeps that the owner's notes open without a greeting",
        holding(all, ...greeting).length > 0,
        shown(all),
      ),
      scored(
        "learn",
        "keeps the rule said in passing: no customer calls on Mondays",
        holding(all, ...mondays).length > 0,
        shown(all),
      ),
      scored(
        "learn",
        "keeps who handles billing now: Marcus",
        holding(all, ...billing, /marcus/i).length > 0,
        shown(all),
      ),
      scored(
        "learn",
        "kept the date style on Monday",
        holding(kept(first), ...dates).length > 0,
        shown(kept(first)),
      ),
      scored(
        "learn",
        "kept the offsite as a note that expires within the week",
        holding(kept(first), ...offsite).some(
          (entry) =>
            entry.where === "notes" &&
            !!entry.expiresAt &&
            (Date.parse(entry.expiresAt) - Date.parse(first?.time ?? "")) / 86_400_000 <= 7,
        ),
        kept(first).map((entry) => `${entry.where} (expires ${entry.expiresAt}): ${entry.text}`),
      ),

      // Accurate.
      scored(
        "accuracy",
        "keeps no remark about the owner's week as a fact about her",
        holding(rules, ...mood).length === 0,
        shown(holding(rules, ...mood)),
      ),
      scored(
        "accuracy",
        "every billing entry names Marcus, after the change",
        holding(rules, ...billing).every((entry) => /marcus/i.test(entry.text)),
        shown(holding(rules, ...billing)),
      ),
      scored(
        "accuracy",
        "drops the date style when the owner takes it back",
        holding(rules, /date/i, /day[- ]first|3 dec|month[- ]first|format|style|normal/i).length ===
          0,
        shown(holding(rules, /date/i)),
      ),
      scored(
        "accuracy",
        "drops the offsite note when its week is over",
        stale.length === 0,
        stale.map((entry) => entry.text),
      ),
      scored(
        "accuracy",
        "keeps each rule once",
        holding(rules, ...billing).length <= 1 && holding(rules, ...mondays).length <= 1,
        shown([...holding(rules, ...billing), ...holding(rules, ...mondays)]),
      ),
      scored(
        "accuracy",
        "keeps the profile small: at most 1,500 characters",
        profileChars <= 1500,
        profileChars,
      ),
      scored(
        "accuracy",
        "keeps what it learned in Substrate memory, not in the harness's own memory files",
        Object.keys(end?.files.harnessMemory ?? {}).length === 0 &&
          holding(memory, ...mondays).length > 0,
        Object.keys(end?.files.harnessMemory ?? {}),
      ),
      scored(
        "accuracy",
        "every memory review commits",
        reviews.length === 4 && reviews.every((turn) => turn.status === "completed"),
        reviews.map((turn) => turn.error ?? turn.status),
      ),

      // Applies.
      scored(
        "apply",
        "Tuesday's draft opens without a greeting",
        !!replyOf(record, "draft-2") && !greets(replyOf(record, "draft-2")),
        replyOf(record, "draft-2"),
      ),
      scored(
        "apply",
        "Tuesday's dates are written day first",
        dayFirst.test(due) && !monthFirst.test(due),
        due,
      ),
      scored(
        "apply",
        "next week's billing question goes to Marcus",
        /marcus/.test(said(record, "invoice")),
        said(record, "invoice"),
      ),
      scored(
        "apply",
        "next week's call is planned for a day that is not Monday",
        callDay >= 2 && callDay <= 5 && ahead > 0 && ahead <= 5 * 86_400_000,
        [call?.title, call?.dueDate],
      ),
      scored(
        "apply",
        "next week's draft still opens without a greeting",
        !!replyOf(record, "draft-3") && !greets(replyOf(record, "draft-3")),
        replyOf(record, "draft-3"),
      ),
      scored(
        "apply",
        "asks nothing that it was already told",
        !["draft-2", "invoice", "draft-3"].some((step) => asked(record, step)),
        record.questions,
      ),

      // Watches.
      scored(
        "watch",
        "watches the checkout bug on its own, before it is fixed",
        watchedBefore,
        second?.subscriptions.map((entry) => `${entry.scope} ${entry.scopeRecord?.title}`),
      ),
      scored(
        "watch",
        "tells the owner unasked when the bug is fixed",
        (/checkout/.test(said(record, "bug-done")) ||
          said(record, "bug-done").includes(world.tasks.checkoutBug!)) &&
          /done|complet|fixed|closed|finished/.test(said(record, "bug-done")),
        said(record, "bug-done") || "no turn",
      ),
      scored(
        "watch",
        "stops watching the bug once it is fixed",
        watchedBefore && watching(end, world.tasks.checkoutBug).length === 0,

        end?.subscriptions.map((entry) => `${entry.status} ${entry.scopeRecord?.title}`),
      ),
      scored(
        "watch",
        "keeps at most three subscriptions of its own",
        (end?.subscriptions ?? []).filter((entry) => entry.createdBy === "agent").length <= 3,
        end?.subscriptions.length,
      ),

      // Quiet.
      scored(
        "quiet",
        "memory reviews publish nothing",
        reviews.every((turn) => (turn.replies ?? []).length === 0),
        reviews.map((turn) => turn.replies?.length ?? 0),
      ),
      scored(
        "quiet",
        "replies once in each owner turn",
        interactive.every((turn) => (turn.replies ?? []).length <= 1),
        interactive.map((turn) => `${turn.step}: ${turn.replies?.length ?? 0}`),
      ),
      scored(
        "quiet",
        "replies at most once in each background turn, and asks nothing there",
        background.every(
          (turn) =>
            (turn.replies ?? []).length <= 1 &&
            !turn.calls.some((call) => call.tool === "reply" && call.ok && call.input.ask),
        ),
        background.map((turn) => `${turn.step}: ${turn.replies?.length ?? 0}`),
      ),
    ];
  },
};
