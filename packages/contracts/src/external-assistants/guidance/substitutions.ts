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

/** An interactive turn, for an assistant: the server's item rule (requireOwnerItem), in words. */
const ownerItem = "for an open inbox item from your owner, passed as itemId";

/**
 * What runs only in an interactive turn runs only for the owner's open item. A post to another
 * place has no such rule for an assistant: a subscription item has no place of its own.
 */
const interactiveTurnsOnly: readonly ExternalSubstitution[] = [
  {
    source: "substrate-tasks",
    find: "- In an interactive turn, post in it with",
    replace: "- Post in it with",
  },
  {
    source: "substrate-crm",
    find: " These run only in interactive turns.",
    replace: ` These run only ${ownerItem}.`,
  },
  {
    source: "substrate-records",
    find: "- Sharing runs at once, but only in an interactive turn.",
    replace: `- Sharing runs at once, but only ${ownerItem}.`,
  },
  {
    source: "substrate-messaging",
    find: "- It runs at once, only in an interactive turn.",
    replace: `- It runs at once, only ${ownerItem}.`,
  },
  {
    source: "substrate-messaging",
    find: "Uploads and attachment sharing require an interactive turn.",
    replace: `Attachment sharing runs only ${ownerItem}.`,
  },
  {
    source: "substrate-search",
    find: "and only in an interactive turn.",
    replace: `and only ${ownerItem}.`,
  },
  {
    source: "substrate-tasks",
    find: "It runs only in interactive turns.",
    replace: `It runs only ${ownerItem}.`,
  },
  {
    source: "substrate-tables",
    find: "Sharing runs at once, only in an interactive turn, when your owner asks for it.",
    replace: `Sharing runs at once, only ${ownerItem}, when your owner asks for it.`,
  },
];

/** A background turn, for an assistant, is a subscription item. It has no routines. */
const backgroundTurns: readonly ExternalSubstitution[] = [
  {
    source: "substrate-records",
    find: "archiving, sharing and background turns",
    replace: "archiving, sharing and subscription items",
  },
  {
    source: "substrate-records",
    find: "## Background turns\n\nIn background turns, read and prepare recommendations. Do not change records unless the routine asks for it: a change runs at once, and only deletions wait for your owner's approval. Otherwise send a plain reply with your recommendation, without ask, then end the turn.\n\n",
    replace:
      "## Subscription items\n\nFor a subscription item, read and prepare recommendations. Do not change records unless the subscription's instructions ask for it: a change runs at once, and only deletions wait for your owner's approval. Otherwise send a plain reply with your recommendation, without ask, then end the item.\n\n",
  },
  {
    source: "substrate-contacts",
    find: "source messages, links and background turns follow",
    replace: "source messages, links and subscription items follow",
  },
  {
    source: "substrate-crm",
    find: "source messages, links and background turns follow",
    replace: "source messages, links and subscription items follow",
  },
];

/**
 * There is no local folder: files go up with create_upload, a PUT and complete_upload, and come
 * down through a short-lived URL from get_file_url.
 */
const localFiles: readonly ExternalSubstitution[] = [
  {
    source: "apps",
    find: "uses a locator from upload_file or a readable attachment",
    replace: "uses a locator from complete_upload or a readable attachment",
  },
  {
    source: "substrate-files",
    find: "Upload a generated local file with upload_file, then save_file to keep it in Files. An upload alone is temporary.\n",
    replace:
      "Upload a file you made with create_upload and complete_upload, then save_file to keep it in Files. An upload alone is temporary.\n",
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
    find: "a generated file, create it inside your working folder, call `upload_file` with `requestId`, the file's full `path` and `contentType`, then pass",
    replace:
      "a file you made, call `create_upload` with `requestId`, `fileName`, `contentType` and `byteSize`, send PUT to `uploadUrl` with its `headers` and the bytes, call `complete_upload`, then pass",
  },
  {
    source: "substrate-messaging",
    find: ", to post outside the turn's own place, or to send files.",
    replace: ", to post outside the item's own thread, or to send files.",
  },
  {
    source: "substrate-messaging",
    find: "For a generated file, first call `upload_file` with `requestId`, the file's full `path` and `contentType`. Never send a local path as if your owner could open it.",
    replace:
      "For a file you made, first upload it: `create_upload`, a PUT of the bytes to `uploadUrl`, then `complete_upload`.",
  },
];

/** get_me is denied: get_overview gives the owner's actor. */
const deniedTools: readonly ExternalSubstitution[] = [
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
    find: "installs a substrate-* skill with its detailed workflow:",
    replace: "has a substrate-* skill with its detailed workflow. Load it with get_skill:",
  },
  {
    source: "substrate-records",
    find: "- A deletion always waits for your owner's approval. The call returns APPROVAL_PENDING, and the result arrives as a new item in a later turn. Do not retry it or work around it.\n",
    replace:
      "- A deletion always waits for your owner's approval. Pass the inbox item you work on as itemId to execute, so your owner sees the request in its thread. The call returns status approval_pending, and the decision arrives as an approval_result inbox item. Do not retry it or work around it.\n",
  },
  {
    source: "substrate-messaging",
    find: "- Without a target, `reply` answers in the turn's thread; in a DM, in the thread of your owner's latest message.",
    replace: "- With `itemId` and without `to`, `reply` answers in the item's thread.",
  },
  {
    source: "substrate-messaging",
    find: "- A background turn without a thread, such as a routine run, posts its first reply at the top level without `topLevel`, and its later replies under it. Subscription reports stay in one thread.\n",
    replace:
      "- An item without a thread of its own, such as a subscription item, needs `to`. With `itemId` too, the reply also marks the item handled.\n",
  },
  { source: "substrate-messaging", find: "the turn's thread", replace: "the item's thread" },
  ...["substrate-records", "substrate-contacts", "substrate-tasks", "substrate-crm"].map(
    (source): ExternalSubstitution => ({ source, find: "in this turn", replace: "in this item" }),
  ),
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
  ...interactiveTurnsOnly,
  ...backgroundTurns,
  ...localFiles,
  ...deniedTools,
  ...items,
];

/** The text of source with its substitutions applied. */
export function adaptForExternal(source: string, text: string): string {
  return externalSubstitutions
    .filter((substitution) => substitution.source === source)
    .reduce((adapted, { find, replace }) => adapted.split(find).join(replace), text);
}
