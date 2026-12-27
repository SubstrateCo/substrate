import { QueryClient } from "@tanstack/react-query";

import { invalidateRowWrite } from "./invalidation";
import { tableRowQueryOptions, tableRowsQueryOptions } from "./options";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = { op: "response" | "refresh"; version: number };

function open() {
  const client = new QueryClient();
  const detail = tableRowQueryOptions("org", "row").queryKey;
  const page = tableRowsQueryOptions("org", {
    tableId: "table",
    filters: [],
    sort: null,
    limit: 20,
  }).queryKey;
  let newest = 0;
  function refresh(version: number) {
    newest = version;
    const row = {
      entityId: "row",
      tableEntityId: "table",
      title: `${version}`,
      version,
      values: {},
    };
    client.setQueryData(detail, row);
    client.setQueryData(page, { rows: [row], nextCursor: null, schemaVersion: 1 });
  }
  refresh(1);
  return {
    async deliver({ op, version }: Action) {
      newest = Math.max(newest, version);
      if (op === "refresh") refresh(newest);
      else
        await invalidateRowWrite(client, "org", "table", {
          live: true,
          countChanged: false,
          rowIds: ["row"],
          written: [
            { entityId: "row", tableEntityId: "table", title: `${version}`, version, values: {} },
          ],
        });
      return null;
    },
    observe: () => ({
      newest,
      detail: client.getQueryData(detail)?.version,
      page: client.getQueryData(page)?.rows[0]?.version,
    }),
    close: () => client.clear(),
  };
}
type App = ReturnType<typeof open>;
const rows = host({
  open,
  act: (app: App, action: Action) => app.deliver(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});
export default test<Action, undefined, { rows: typeof rows }>({
  id: "table-row-response-order",
  hosts: { rows },
  maxSteps: 8,
  choices: () => [
    choice<Action>({ op: "refresh", version: 3 }),
    ...[2, 3, 4].map((version) => choice<Action>({ op: "response", version })),
  ],
  act(w, action) {
    w.hosts.rows.send(action);
  },
  check(w) {
    const { newest, detail, page } = w.snapshots.rows;
    assert(
      detail === newest && page === newest,
      "newest-row",
      `expected ${newest}, got ${detail}/${page}`,
    );
  },
});
