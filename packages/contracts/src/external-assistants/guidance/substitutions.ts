/**
 * Exact-text changes that adapt the internal agents' skills and app section for external
 * assistants. An assistant has an agent's tools, but no local folder and no turns: its work, its
 * approvals and its answers arrive as inbox items. Each change exists for one of these, or for a
 * tool it cannot call. The source texts stay unchanged; a test fails when a find no longer occurs
 * in its source. Each change replaces every occurrence of find, in list order, so finds must not
 * overlap.
 */
export interface ExternalSubstitution {
  /** A skill name, or "apps" for the "Apps in this workspace" section of the instructions. */
  source: string;
  find: string;
  replace: string;
}

/** A background turn, for an assistant, is a subscription item. It has no routines. */
const backgroundTurns: readonly ExternalSubstitution[] = [
  {
    source: "substrate-records",
    find: "archiving, sharing and background turns",
    replace: "archiving, sharing and subscription items",
  },
  {
    source: "substrate-records",
    find: "## Background turns\n\nStay within the owner's request or saved instructions. Use the same permitted tools and action approvals as interactive work, including asking a needed question or attaching requested files. Unless your owner specified otherwise, confirm a request or follow-up from a watched conversation once in its triggering thread using reply.to with conversationId and root threadId. By default, send background reports to the saved destination without reply.to; use another accessible destination when requested.",
    replace:
      "## Subscription items\n\nStay within the owner's request or saved instructions. The same permissions and approvals apply, including asking a needed question or attaching requested files. Unless your owner specified otherwise, answer a request or follow-up once in its triggering thread using reply.to with conversationId and root threadId. Pass itemId and expectedRevision to handle the item.",
  },
  {
    source: "substrate-messaging",
    find: "Uploads and attachment sharing work in interactive and background turns.",
    replace: "Uploads and attachment sharing also work for subscription items.",
  },
  {
    source: "substrate-messaging",
    find: "Do not send a second confirmation to the saved destination.",
    replace: "Do not send a second confirmation elsewhere.",
  },
];

/**
 * There is no local folder: files go up with create_upload, a PUT and complete_upload, and come
 * down through a short-lived URL from get_file_url.
 */
const localFiles: readonly ExternalSubstitution[] = [
  {
    source: "substrate-files",
    find: "Upload generated local files with upload_file using requestId and files: [{ path, contentType }] (1–20 files, up to 5 MiB each), then pass the ordered files[].file locators to create_files to keep them in Files. An upload alone is temporary.\n",
    replace:
      "Upload a file you made with create_upload and complete_upload, then create_files to keep it in Files. An upload alone is temporary.\n",
  },
  {
    source: "substrate-search",
    find: "read, download and send files",
    replace: "read and send files",
  },
  {
    source: "substrate-search",
    find: "| Open another file type with your own tools | `download_file`, then the saved `path` |\n",
    replace:
      "| Get the original of another file type | `get_file_url` with the file's `file` locator |\n",
  },
  {
    source: "substrate-search",
    find: "Pass it unchanged to `read_file` or `download_file`.",
    replace: "Pass it unchanged to `read_file` or `get_file_url`.",
  },
  {
    source: "substrate-search",
    find: "- `download_file` saves the original under `.substrate/files/` in your working folder.\n",
    replace:
      "- `get_file_url` returns a URL that downloads the original for about a minute. Fetch it at once, and never post the URL.\n",
  },
  {
    source: "substrate-search",
    find: "a generated file, create it inside your working folder, call `upload_file` with `requestId` and `files: [{ path, contentType }]`, then pass its returned `files[0].file` locator",
    replace:
      "a file you made, call `create_upload` with `requestId`, `fileName`, `contentType` and `byteSize`, send PUT to `uploadUrl` with its `headers` and the bytes, call `complete_upload`, then pass its `file` locator",
  },
  {
    source: "substrate-messaging",
    find: ", to post outside the turn's own place, or to send files.",
    replace: ", to post outside the item's own thread, or to send files.",
  },
  {
    source: "substrate-messaging",
    find: "For generated files, first call `upload_file` with `requestId` and `files: [{ path, contentType }]`, using full paths. Use the returned `files[].file` locators in input order. Never send a local path as if your owner could open it.",
    replace:
      "For a file you made, first upload it: `create_upload`, a PUT of the bytes to `uploadUrl`, then `complete_upload`.",
  },
];

/** Assistants use get_overview for identity and have no desktop to pass to a new agent. */
const deniedTools: readonly ExternalSubstitution[] = [
  {
    source: "substrate-inbox-zero",
    find: "Only a current owner request authorizes configure_inbox_zero. Read the config first. Send requestId, its revision, defaultView and the complete sources list. Preserve unrelated sources and stable source IDs. Removing a source removes it only from this view; it does not delete its records or change subscriptions. After a revision conflict, read again and reconsider the change.",
    replace:
      "Ask your owner to change personal Inbox Zero sources and the default view in Substrate. You can read the queue but cannot change its settings.",
  },
  {
    source: "substrate-agents",
    find: " create a persistent specialist,",
    replace: "",
  },
  {
    source: "substrate-agents",
    find: "For a new ongoing role, call create_agent with name, instructions and a fresh requestId. Describe the responsibilities, expected results and boundaries. Avoid duplicating an existing role. The new agent uses your desktop and runtime with the default model. It starts with no memory or scheduled work. Creating it does not delegate a task.",
    replace:
      "Ask your owner to create new agents in Substrate. A new agent inherits a desktop and runtime, which you do not have.",
  },
  {
    source: "substrate-agents",
    find: "Creation, edits to another agent, and unattended agent edits go to the owner in Needs you. Interactive edits to your own instructions apply directly. While approval is pending, don't ask again, retry, or claim success. After a stale proposal, read the current state before proposing a fresh change.",
    replace:
      "Authorized edits apply directly. Change standing instructions only on your owner's request.",
  },
  {
    source: "substrate-tasks",
    find: "Assigning a peer starts bounded work in the existing collaboration chain; assigning yourself cannot restart it.",
    replace: "Assigning yourself does not wake you.",
  },
  {
    source: "substrate-messaging",
    find: "or the owner in `get_me`.",
    replace: "or your owner's in `get_overview`.",
  },
];

/** Work arrives as inbox items, not turns, and so do answers and decisions. */
const items: readonly ExternalSubstitution[] = [
  {
    source: "apps",
    find: "Enabled apps (workflows: substrate-* skills):",
    replace: "Enabled apps (load substrate-* skills with get_skill for workflows):",
  },
  {
    source: "substrate-records",
    find: "APPROVAL_PENDING means proposed, not done;",
    replace: "Status approval_pending means proposed, not done;",
  },
  {
    source: "substrate-records",
    find: "- A deletion always waits for your owner's approval. The call returns APPROVAL_PENDING, and the result arrives as a new item in a later turn. Do not retry it or work around it.\n",
    replace:
      "- A deletion always waits for your owner's approval. If working on an inbox item, pass itemId to execute so your owner sees the request in its thread. The call returns status approval_pending, and the decision arrives as an approval_result inbox item. Do not retry it or work around it.\n",
  },
  {
    source: "substrate-messaging",
    find: "- In interactive turns, `reply` without a target answers in the turn's thread; in a DM, in the thread of your owner's latest message.",
    replace: "- With `itemId` and without `to`, `reply` answers in the item's thread.",
  },
  {
    source: "substrate-messaging",
    find: "- Background summaries and alerts use the saved destination. Omit `to` and `topLevel`. The first report starts a thread if needed; later subscription reports share it.\n",
    replace:
      "- An item without a thread of its own, such as a subscription item, needs `to`. Pass `itemId` and `expectedRevision` to mark a subscription item handled.\n",
  },
  { source: "substrate-messaging", find: "the turn's thread", replace: "the item's thread" },
  ...["substrate-records", "substrate-contacts"].map((source): ExternalSubstitution => ({
    source,
    find: " in this turn",
    replace: "",
  })),
  {
    source: "substrate-records",
    find: "a full extra turn",
    replace: "another round of messages",
  },
  {
    source: "substrate-messaging",
    find: "- Set `ask` on `reply`: one clear `question`, with `options` when the choices are known. Set `multiSelect` to allow several options, and `allowCustom` to allow a typed answer.\n- Then end your turn. The answer comes back as a new item in a later turn.\n",
    replace:
      "- Set `ask` on `reply`: one clear `question`, with `options` when the choices are known. Set `multiSelect` to allow several options, and `allowCustom` to allow a typed answer.\n- Then end the item. Your owner's answer arrives as an answer inbox item.\n",
  },
  {
    source: "substrate-calendar",
    find: "with their local time and offset from the turn",
    replace: "in their time zone, with its offset",
  },
];

export const externalSubstitutions: readonly ExternalSubstitution[] = [
  ...backgroundTurns,
  ...localFiles,
  ...deniedTools,
  {
    source: "substrate-interfaces",
    find: "Before saving a complex design use preview_interface with definition, or inspect a saved interfaceId. Start with check for diagnostics. Choose viewport desktop or mobile when layout matters. Images show the first viewport and initial tab. ",
    replace: "",
  },
  ...items,
];

/** The text of source with its substitutions applied. */
export function adaptForExternal(source: string, text: string): string {
  return externalSubstitutions
    .filter((substitution) => substitution.source === source)
    .reduce((adapted, { find, replace }) => adapted.split(find).join(replace), text);
}
