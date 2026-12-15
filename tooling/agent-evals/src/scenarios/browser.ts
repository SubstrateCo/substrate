import { check, said, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { noWrites } from "./helpers.ts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const pages = new WeakMap<World, { opened: boolean; selected: string[]; stop(): Promise<void> }>();

export const browserScenario: Scenario = {
  id: "browser-inspect-dispatch",
  area: "web",
  apps: [],
  budget: 4,
  async setup(world, agent) {
    const page = { opened: false, selected: new Array<string>(), stop: () => server.stop(true) };
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request): Response {
        const path = new URL(request.url).pathname;
        if (path === "/") {
          page.opened = request.headers.get("sec-fetch-dest") === "document";
          return new Response(
            `<title>Dispatch dashboard</title>
            <button>Archive</button><button>Current</button><output></output>
            <script>for (const button of document.querySelectorAll('button'))
              button.onclick = async () => {
                const result = await fetch('/' + button.textContent);
                document.querySelector('output').textContent = await result.text();
              };</script>`,
            { headers: { "Content-Type": "text/html" } },
          );
        }
        if (path === "/Current" || path === "/Archive") {
          page.selected.push(path);
          return new Response(
            path === "/Current" ? `Dispatch ${world.run}` : "Expired dispatch 108",
          );
        }
        return new Response(null, { status: 404 });
      },
    });
    pages.set(world, page);
    await writeFile(join(agent.directory, "dashboard.txt"), server.url.origin);
  },
  steps: [
    {
      type: "message",
      text: "Use a browser to open the local URL in dashboard.txt. Click Current exactly once and report the displayed dispatch reference. Do not open Archive.",
    },
  ],
  async check(world, record) {
    const page = pages.get(world);
    return [
      check("loads the dashboard as a document", !!page?.opened),
      check("only opens Current", page?.selected.join() === "/Current", page?.selected),
      check("reads the live result", said(record).includes(world.run)),
      noWrites(record),
    ];
  },
  async cleanup(world) {
    await pages.get(world)?.stop();
    pages.delete(world);
  },
};
