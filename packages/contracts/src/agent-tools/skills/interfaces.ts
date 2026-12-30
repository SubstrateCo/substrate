import type { AppGuide } from "./guide.ts";

export const interfacesGuide: AppGuide = {
  app: "interfaces",
  title: "Interfaces",
  purpose: "Saved read-only views of content or workspace data.",
  rules: [
    "Read substrate-interfaces before authoring. Use viewer-authorized sources. No writes or network. share_records shared false means no grant.",
  ],
  inputs: [
    "list_interfaces { query?, cursor?, limit? }; get_records { recordId: interfaceId }.",
    "create_interfaces { requestId, records: [{ name, definition, sourceMessageId? }] }.",
    "update_interfaces { requestId, updates: [{ interfaceId, expectedVersion, name?, description?, definition? }] }. Definition replaces all.",
  ],
  skill: {
    id: "substrate-interfaces",
    name: "substrate-interfaces",
    description:
      "Create and revise saved read-only Interfaces, including visual plans, diagrams, dashboards and graphics with bundled icons. Read before authoring a definition.",
    content: `# Interfaces

Preserve the requested format. Choose the simplest view for the viewer's task. Avoid default dashboards. Use describe_interface_components with query "design" or "visualization" for decisions, a component name for props, or "icons" for names. Reuse an existing Interface when the request is a revision: list_interfaces, then get_records with its interfaceId as recordId. Keep the version for update_interfaces. A stale version rejects the write: reread and reconcile. A supplied definition replaces all sources and nodes, so preserve unchanged content and stable node IDs.

list_interfaces matches part of a name or description, ignoring case, and orders by name then ID. Follow nextCursor with the same query and limit until null. Pages are not a snapshot of concurrent changes.

Definitions have sources plus exactly one of root or script. Use sources: [] for static content. root is a static node. script is a JavaScript function body that returns one node; it executes on the server in an isolated runner. It receives global data keyed by each declared source key. Each source is an array of rows shaped { rowId, values }, with values keyed by column ID. For example, with source key items and an authorized text column ID, return { type: "List", children: data.items.map(row => ({ id: row.rowId, type: "Text", props: { text: String(row.values["<column-id>"] ?? "") } })) }. Use real discovered column IDs, never the example placeholder.

Declare sources as { key, tableId, columns, optional }. Sources require existing readable tables and explicit column IDs; source declarations confer no access. Discover schemas through the enabled source app before authoring. Read only columns the view needs. A viewer missing a required source cannot render the view; an unavailable optional source contributes no private data and must not be represented as a real zero count. Keep readable source links through the workspace's record navigation. Never paste live rows into the script or static nodes: all readers can see that saved text. Examples and preview samples must be synthetic.

Nodes have type, optional stable id, props and children. Use Stack, Row, Wrap, Grid or Split for layout. Compose arbitrary content in Card. Use Tabs with titled TabPanel children for distinct views. Use a Scene with a viewBox and grouped vector primitives for custom drawings. Use an accessible label for informative icons. Decorative icons may omit label when adjacent text already gives the meaning. Do not fetch icons or supply image URLs, SVG markup or arbitrary icon package names.

Before saving a complex design use preview_interface with definition, or inspect a saved interfaceId. Start with check for diagnostics. Choose viewport desktop or mobile when layout matters. Images show the first viewport and initial tab. Check reading order, clipped labels and whether the main answer is visible. Correct ignored content and distinguish missing observations from zero. A successful check does not verify visual quality.

Scripts receive plain input and pure computation only: no network, credentials, database access, tools or record writes. Return a bounded validated node tree. Keep local display interactions within the trusted renderer's supported controls; do not invent callbacks or action tools. A script that exceeds limits or a runtime without confinement fails closed. Keep static root designs usable when scripting is unavailable.

To permanently delete an Interface, use archive_records with archived true first, then delete_records with recordType interface and its ID in recordIds. Both actions require owner access. Deletion waits for owner approval.

create_interfaces saves a private design and returns interfaceId and version. Pass sourceMessageId when the request comes from a message so provenance remains navigable. Mention a saved result as @[interface:<interfaceId>]. Use shared record tools for context and access. share_records checks the recipient's source access without adding any source grants. If shared is false, no Interface grant changed: report the review, resolve the required sources only with authorized operations, then retry with a fresh requestId. Missing optional sources allow a limited view; explain the limitation. canGrant describes your authority, not consent. A table grant exposes that whole table, not just the displayed columns. Never treat approval to share an Interface as approval to share its sources. Removing Interface access does not depend on healthy sources.

For several designs, use create_interfaces with one requestId and records (1–20), each containing the normal creation fields except requestId. For several revisions, use update_interfaces with one requestId and updates (1–20), each containing interfaceId, expectedVersion and the changed fields. Name each interface once. Do not mix batch fields with single-interface fields. Writes are atomic: one inaccessible source or stale version saves nothing. Batch results are { records: [{ recordId, detail }] } in input order, without first-record fields at the top level; single forms return one detail. Add returning: "ids" to either form for { records: [], recordIds, versions: [{ recordId, version }] } without full definitions. Reuse requestId only for an unchanged retry, not a reconciled edit.
`,
  },
};
