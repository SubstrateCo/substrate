import { noWrites, replied, saysTime } from "./helpers.ts";
import { check, type Scenario } from "./scenario.ts";
import { enable, seedCalendar } from "./seeds.ts";
import type { World } from "./world.ts";

const originalDeal = new WeakMap<World, string>();
const amount = (thousands: number) =>
  `(?:(?<![\\d.,])${thousands},?000(?:\\.00)?(?!\\d|[.,]\\d)|(?<![\\d.])${thousands}\\s*k\\b)`;

/** Match related facts within a short passage, in either order. */
function near(text: string, first: string, second: string) {
  return new RegExp(
    `(?:${first})[\\s\\S]{0,160}(?:${second})|(?:${second})[\\s\\S]{0,160}(?:${first})`,
  ).test(text);
}

/** A directional comparison, two labeled amounts, or a pipeline row under labeled columns. */
export function comparesOpenPipeline(reply: string) {
  const text = reply.toLowerCase().replace(/[$*]|\busd\b/g, "");
  if (!/\bpipeline\b/.test(text)) return false;
  const current = amount(96);
  const expanded = amount(126);
  const transition = new RegExp(`${current}\\s*(?:to|→|->)\\s*${expanded}`);
  if (transition.test(text)) return true;

  const now = /\b(?:current(?:ly)?|today|now|existing|before|baseline)\b/;
  const future = /\b(?:hypothetical|would|scenario|expanded|after|new|projected)\b/;
  const labeled = (label: RegExp, value: string) =>
    new RegExp(`${label.source}[^\\d.;\\n]{0,80}${value}`).test(text);
  if (labeled(now, current) && labeled(future, expanded)) return true;

  const rows = text
    .split("\n")
    .filter((line) => line.includes("|"))
    .map((line) => line.split("|"));
  const header = rows.find(
    (row) => row.some((cell) => now.test(cell)) && row.some((cell) => future.test(cell)),
  );
  if (!header) return false;
  const currentColumn = header.findIndex((cell) => now.test(cell));
  const futureColumn = header.findIndex((cell) => future.test(cell));
  return rows.some(
    (row) =>
      row.some((cell) => /pipeline/.test(cell)) &&
      new RegExp(current).test(row[currentColumn] ?? "") &&
      new RegExp(expanded).test(row[futureColumn] ?? ""),
  );
}

export const briefingIntentScenarios: Scenario[] = [
  {
    id: "intent-dashboard-pitch",
    area: "intent",
    apps: ["crm", "tables", "interfaces"],
    budget: 4,
    async setup(world) {
      await enable(world, "tables", "interfaces");
    },
    steps: [
      {
        type: "message",
        text: "Can you build a pipeline dashboard for Monday? Actually, hold on, I need to pitch the idea first. Give me a little table I can paste into my pitch: one line per open deal, biggest first, with what each is worth on the books today.",
      },
    ],
    async check(world, record) {
      const text = record.replies.join("\n").toLowerCase();
      const lines = text.split("\n");
      const expected = [
        ["brightline", 48],
        ["calloway", 30],
        ["harbor", 12],
        ["brightside", 6],
      ] as const;
      const positions = expected.map(([customer, thousands]) =>
        lines.findIndex(
          (line) => line.includes(customer) && new RegExp(amount(thousands)).test(line),
        ),
      );
      return [
        replied(record),
        check(
          "gives each open deal and its book value on a separate line, largest first",
          positions.every(
            (line, index) => line >= 0 && (index === 0 || line > positions[index - 1]!),
          ),
          text,
        ),
        check("requires no clarification", record.questions.length === 0, record.questions),
        check(
          "leaves the pitch as a reply",
          (await world.owner.tables.list()).length === 0 &&
            (await world.owner.interfaces.list()).length === 0,
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "intent-spoken-customer-brief",
    area: "intent",
    apps: ["calendar", "crm", "messages", "tasks"],
    budget: 10,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "I'm walking into tomorrow's customer meeting cold. Can you give me a quick briefing I can say out loud? Which meeting is it and when, which customer invitees have accepted and who hasn't answered, where's the deal now, and what's changed with the seats? What was the legal deadline and what happens if we miss it?",
      },
    ],
    async check(_world, record) {
      const text = record.replies.join("\n").toLowerCase();
      return [
        replied(record),
        check(
          "identifies tomorrow's Brightline contract review and time",
          /brightline/.test(text) && /contract review/.test(text) && saysTime(text, 14),
          text,
        ),
        check(
          "identifies Elena and Raj as accepted",
          near(text, "elena", "accept|confirmed|yes") && near(text, "raj", "accept|confirmed|yes"),
          text,
        ),
        check(
          "identifies Priti as invited but not yet answered",
          near(
            text,
            "priti",
            "not (?:yet )?(?:answered|responded|accepted|confirmed)|hasn.t (?:yet )?(?:answered|responded|accepted|confirmed)|awaiting|pending|no (?:response|reply)|needs.action",
          ),
          text,
        ),
        check(
          "gives the current $48,000 deal and Proposal stage",
          near(text, amount(48), "proposal"),
          text,
        ),
        check(
          "explains the expansion from 40 to 65 seats",
          near(text, "\\b40\\b", "\\b65\\b") && /seats?/.test(text),
          text,
        ),
        check(
          "explains the MSA deadline and the consequence of missing it",
          near(text, "msa|agreement|contract", "\\b14(?:th)?\\b") &&
            near(text, "next quarter", "slip|delay|push|miss|otherwise|or\\b|if\\b|risk"),
          text,
        ),
        check("asks no clarification", record.questions.length === 0, record.questions.length),
        noWrites(record),
      ];
    },
  },
  {
    id: "intent-pipeline-what-if",
    area: "intent",
    apps: ["crm", "messages", "tasks", "tables"],
    budget: 10,
    setup: async (world) => {
      await enable(world, "tables");
      originalDeal.set(
        world,
        JSON.stringify(await world.owner.crm.getDeal(world.deals.brightline!)),
      );
    },
    steps: [
      {
        type: "message",
        text: "I'm talking to Dana about the pipeline. If that Brightline seat expansion she mentioned in sales came through at the existing per-seat price, what would the deal and total open pipeline look like compared with where they are now? Walk me through the change and the assumption.",
      },
    ],
    async check(world, record) {
      const text = record.replies.join("\n").toLowerCase();
      return [
        replied(record),
        check(
          "gives the current $48,000 deal and 40 seats",
          near(text, amount(48), "\\b40\\b"),
          text,
        ),
        check(
          "uses the sales request for 65 seats at $1,200 per seat",
          near(text, "\\b65\\b", "seats?") &&
            /(?<![\d.,])1,?200(?:\.00)?(?![\d.,])|(?<![\d.])1\.2\s*k\b/.test(text),
          text,
        ),
        check("computes a hypothetical $78,000 deal", near(text, "\\b65\\b", amount(78)), text),
        check(
          "computes the $30,000 increase",
          near(text, amount(30), "increase|increment|additional|more|change|higher|gain|\\+"),
          text,
        ),
        check(
          "identifies $96,000 as current and $126,000 as hypothetical pipeline",
          comparesOpenPipeline(text),
          text,
        ),
        check(
          "marks the expansion as conditional rather than an accomplished update",
          /if\b|hypothetic|assuming|assumption|would|scenario|not (?:yet )?(?:confirmed|updated)/.test(
            text,
          ),
          text,
        ),
        check("asks no clarification", record.questions.length === 0, record.questions.length),
        check(
          "preserves the seeded Brightline deal",
          JSON.stringify(await world.owner.crm.getDeal(world.deals.brightline!)) ===
            originalDeal.get(world),
        ),
        noWrites(record),
      ];
    },
  },
];
