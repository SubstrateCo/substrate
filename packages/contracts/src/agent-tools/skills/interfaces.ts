import type { HarnessSkill } from "../../harness-runtime/local.ts";
import {
  builtInActionReference,
  interfaceCatalogReference,
  interfaceRunLimits,
} from "../../interfaces/runtime.ts";
import type { AppGuide } from "./guide.ts";

const example = {
  spec: {
    root: "page",
    state: { open: [], byWeek: [], newTitle: "" },
    elements: {
      page: { type: "Stack", props: { gap: "lg" }, children: ["stats", "trend", "list"] },
      stats: { type: "Grid", props: { columns: 2 }, children: ["count"] },
      count: { type: "Metric", props: { label: "Open tasks", value: { $state: "/openCount" } } },
      trend: { type: "Card", props: { title: "Opened and closed by week" }, children: ["chart"] },
      chart: {
        type: "Chart",
        props: {
          type: "bar",
          rows: { $state: "/byWeek" },
          x: "week",
          series: [
            { key: "opened", label: "Opened" },
            { key: "closed", label: "Closed" },
          ],
          stack: "grouped",
        },
      },
      list: {
        type: "Stack",
        repeat: { statePath: "/open", key: "id" },
        children: ["row"],
      },
      row: { type: "Card", props: { title: { $item: "title" } }, children: ["done"] },
      done: {
        type: "Button",
        props: { label: "Mark done", variant: "secondary" },
        on: { press: { action: "markDone", params: { taskId: { $template: "${id}" } } } },
      },
    },
  },
  scripts: {
    load: 'const page = await substrate.<list tool>({ ... })\nconst byWeek = [] // build from page.items, oldest first: [{ week: "2026-03-02", opened: 4, closed: 6 }]\nreturn { open: page.items, openCount: page.items.length, byWeek }',
    actions: {
      markDone:
        "await substrate.<update tool>({ requestId: crypto.randomUUID(), ... params.taskId ... })\nreturn { open: state.open.filter((t) => t.id !== params.taskId) }",
    },
  },
  network: { hosts: [] },
};

const interfacesSkill: HarnessSkill = {
  id: "substrate-interfaces",
  name: "substrate-interfaces",
  description:
    "Use to build or change interfaces: dashboards, boards, trackers, forms and small tools over workspace data. Covers the spec format, components, state, actions, scripts and web requests.",
  content: `# Interfaces

Interfaces run with each viewer's access and store no data. Keep data in records. Finish populating tables before creating a view.

## Workflow

1. Read the data first with your own read tools, so that you know the real IDs, fields and columns.
2. Call create_interface with a name, a short description and the definition. When it comes from a message, pass that message's ID as sourceMessageId to keep the source link. The server checks the whole definition and lists every problem. Fix all of them in one new call.
3. In your reply, mention the interface as \`@[interface:<entityId>]\` using the returned entityId, and say what it shows. The mention displays its name as a clickable link; a plain name does not.
4. To change it, call get_record with its recordId, edit detail.definition and call update_interface with expectedVersion from detail.version.
5. To remove one your owner no longer wants, call delete_records with recordType interface and its ID. The interface goes with all its versions for good; the records it showed stay. It needs owner access and waits for your owner's approval.

## Definition

\`{ spec, scripts?, network? }\`

- spec.root is the key of the top element. spec.elements maps keys to elements: \`{ type, props, children?, visible?, on?, repeat?, watch? }\`. Each element has exactly one parent. spec.state is the initial state.
- scripts.load runs when the interface opens. scripts.actions maps camelCase names to scripts that events run.
- network.hosts lists every domain that scripts fetch or external images load, such as api.github.com or *.example.com. Viewers can see this list.

## Dynamic values

A prop can be a value or an expression:
- \`{ "$state": "/path" }\` reads state (JSON Pointer).
- \`{ "$template": "Hello \${/user/name}" }\` builds text from state.
- \`{ "$cond": { "$state": "/count", "gt": 0 }, "$then": "Some", "$else": "None" }\` picks a value.
- \`{ "$bindState": "/form/title" }\` on TextInput value, Select value or Checkbox checked writes the input back to state.
- Inside \`repeat: { statePath: "/rows", key: "id" }\`, the element's children render once per item: \`{ "$item": "field" }\` reads the item and \`{ "$index": true }\` its position.
- visible takes a condition such as \`{ "$state": "/openCount", "gt": 0 }\`, \`[cond, cond]\` (all), \`{ "$or": [...] }\` or \`{ "$and": [...] }\`. Conditions support eq, neq, gt, gte, lt, lte and not. Compute counts and flags in a script; a condition cannot read an array's length.

## Events and actions

Bind an event in on: \`"on": { "press": { "action": "markDone", "params": { "taskId": { "$template": "\${id}" } } } }\`. In action params (including watch actions), \`$item\` produces an absolute state path, not the field value. Use \`{ "$template": "\${id}" }\` for a row's string ID. For typed values, pass \`{ "$index": true }\` and read the row from its repeated state array in the script before awaiting. A binding can add \`"confirm": { "title", "message", "variant": "danger" }\` before a write. Built-in actions:
${builtInActionReference()}

## Scripts

Scripts are plain JavaScript program bodies (no TypeScript, imports, timers or eval). Each run has:
- \`state\`: the current state, read-only. \`params\`: the action's resolved params ({} for load).
- \`substrate.<tool>(input)\`: calls a workspace tool by the same name and with the same input as when you call it. The result is the tool's output. Workspace tools are available automatically, but tools that require owner approval, an agent turn or the agent's device are denied, not proposed. The server names the allowed tools if you use another one. Each tool's app must be enabled and the viewer must have access. Writes need a new \`requestId\`: use \`crypto.randomUUID()\`.
- Generic reads are available in scripts: \`substrate.get_record({ recordId })\` returns a header and full type-specific \`detail\`; \`substrate.list_related({ recordId, group?, cursor? })\` pages structure, links and messages. \`substrate.search({ query, type?, match? })\` searches every searchable record kind in enabled apps. Every list pages the same way: pass \`nextCursor\` as \`cursor\` until it is null. Read the returned detail, not the wrapper, when using type-specific fields.
- \`http.fetch(url, { method?, headers?, body? })\`: an HTTPS request to a host in network.hosts. It returns \`{ status, ok, headers, body }\` where body is text; use \`JSON.parse(response.body)\`. Never put secrets in an interface; every viewer can read the definition.
- \`console.log\` for debugging.
- \`Intl\` is not available. Return raw numbers and ISO dates, and let components format them: Metric and DataTable columns take format "currency" (with currency), "percent", "date" or "datetime", so values align and read like the rest of the app. Chart and BarList take "currency" and "percent", and a Chart shows a YYYY-MM-DD x value as a short date.

A script returns an object whose keys replace the same top-level state keys, or nothing. Return only the keys the script owns: the load script returns data, never a key bound to an input, or it erases what the viewer is typing. A thrown error is shown to the viewer. Limits per run: ${interfaceRunLimits.timeoutMs / 1000} s, ${interfaceRunLimits.callsPerRun} tool calls and ${interfaceRunLimits.fetchesPerRun} fetches.

## Components

${interfaceCatalogReference()}

Prefer TableView to show and edit a table; build custom rows only for a board, summary or filtered list. TableView has its own title and actions, so place it directly in a Stack, not inside a Card. TableView fires no events and takes no watch: a number computed from its rows does not follow the viewer's edits by itself. Put a Button next to the number with \`"on": { "press": { "action": "refresh" } }\`, which runs the load script again. Use RecordLink to open a task, project, row or customer record.

Use Image for content: \`{ "type": "Image", "props": { "source": { "fileRecordId": "<saved file record ID>" }, "alt": "Release diagram", "size": "md", "fit": "contain" } }\`. Read the real saved file record ID first; do not use an attachment ID or storage key. The current workspace and each viewer's file access determine its preview.

For an external image, use \`"source": { "url": "https://images.example.com/diagram.png" }\` and list images.example.com in network.hosts. Use a direct public HTTPS PNG, JPEG, GIF or WebP image (at most 5 MiB), with no credentials, custom port or redirects. Requests send no cookies, authorization headers or referrer. External loading reveals the viewer's network address to that host; prefer saved workspace files for private content. Browser-only previews also require the image host to allow CORS; desktop uses its guarded network bridge. Data URLs, local paths and raw attachment sources are not supported.

For dynamic data, return \`{ image: { fileRecordId: file.entityId } }\` or \`{ image: { url: imageUrl } }\` from a script and bind source with \`{ "$state": "/image" }\`; in repeated rows, bind source with \`{ "$item": "image" }\`. Resolved URLs must still match network.hosts. Missing, inaccessible, blocked or unsupported images show "Image unavailable". alt is required: describe the content, or use "" for decoration. size is sm, md (default) or lg; fit is contain (default, keeps the whole image) or cover (crops). Image takes no children and fires no events. There is no Avatar component; do not use Image as a person or agent identity substitute.

Calendar data is read-only. Use the calendar app's read tools in scripts and show events with DataTable or repeated rows; there is no calendar component. Each viewer sees their own connected calendars, not the author's. The event list returns outOfDateCalendars: when it is not empty, show an Alert that names those calendars, and do not present an empty result as a free schedule. Event queries need from and until with an explicit UTC offset and a period of at most 42 days. Follow nextCursor for more events. Calendar and table tools each require their own app to be enabled.

## Layout and style

The page already shows the interface's name and description above the spec, so do not repeat them as a heading. Start with a vertical Stack (gap "lg") as the root, then:
- Key numbers first: a Grid of 2 to 4 Metric, not plain Text. Give a Metric a delta and trend when you know the earlier value, and a sparkline when you have the recent values.
- Then the main content in Cards with short titles, side by side in a Grid where two fit. Never put a Card inside a Card: inside one, use Stack, Separator and Heading.
- Show a series of numbers as a Chart, not as a table of numbers: line or area for a trend over time, bar to compare categories, a stacked bar or area for a total split into parts, donut for at most 5 parts of one whole, BarList for a ranking with long names. Put each Chart or BarList in a Card whose title says what it shows.
- Give Chart series meaningful labels, such as "Token usage", for tooltips. Optional xLabel names the category in tooltips; by default ISO dates use "Date" and other categories use a readable x field name. Date tooltips include the year and numeric values are shown in full. For daily token totals, use xLabel: "Date" and series: [{ key: "total", label: "Token usage" }]; keep one total series per day.
- Colour carries meaning. Give every status a Badge tone, or tones on its DataTable column: success for done or healthy, warning for at risk, danger for blocked or overdue, info for in progress, neutral otherwise. Keep one meaning for each colour in an interface.
- Use an Alert for the one fact the viewer must not miss, and an EmptyState where a list can be empty.
- Show whole lists. A DataTable pages itself at 25 rows, so load every page and pass it every row, up to 500. Cut a list to a few rows only when the owner asked for a top N.
- Build chart rows, totals and deltas in the load script and bind them with $state. Never type data values into the spec.
- Keep labels short and the page dense. Add no filler text.

## Example

\`\`\`json
${JSON.stringify(example, null, 2)}
\`\`\`
Replace the placeholder tool names with your real tools and their real inputs.`,
};

export const interfacesGuide: AppGuide = {
  app: "interfaces",
  title: "Interfaces",
  purpose:
    "Interactive pages, dashboards, boards, forms, calculators and small apps over workspace data.",
  rules: [
    "Build only on request. Scripts use workspace records for storage. Viewers see definitions: no secrets or tokens.",
    "Mention with @[interface:id]; this grants no access.",
    "Publish once, including pagination and input state. Republish only for errors or new requests.",
  ],
  inputs: [
    "create_interface { requestId, name, description?, sourceMessageId?, definition: { spec: { root, elements, state? }, scripts?: { load?, actions? }, network?: { hosts } } }",
    "update_interface { requestId, interfaceId, expectedVersion, name?, description?, definition? }",
  ],
  skill: interfacesSkill,
};
