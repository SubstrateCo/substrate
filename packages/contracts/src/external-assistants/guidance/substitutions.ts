/**
 * Exact-text changes that adapt the internal agents' skills and app section for external
 * assistants. An external assistant has no local folder and no turns, and its approvals and
 * answers arrive as inbox items. It cannot call the tools that need a turn, so those passages go. The source texts stay
 * unchanged; a test fails when a find no longer occurs in its source. Each change replaces every
 * occurrence of find, in list order, so finds must not overlap.
 */
export interface ExternalSubstitution {
  /** A skill name, or "apps" for the "Apps in this workspace" section of the instructions. */
  source: string;
  find: string;
  replace: string;
}

const interactiveTurnsOnly: readonly ExternalSubstitution[] = [
  {
    source: "substrate-tasks",
    find: "- In an interactive turn, post in it with",
    replace: "- Post in it with",
  },
  { source: "substrate-crm", find: " These run only in interactive turns.", replace: "" },
];

const backgroundTurns: readonly ExternalSubstitution[] = [
  {
    source: "substrate-records",
    find: "archiving, sharing and background turns",
    replace: "archiving and sharing",
  },
  {
    source: "substrate-records",
    find: "## Background turns\n\nIn background turns, read and prepare recommendations. Do not change records unless the routine asks for it: a change runs at once, and only deletions wait for your owner's approval. Otherwise send a plain reply with your recommendation, without ask, then end the turn.\n\n",
    replace: "",
  },
  {
    source: "substrate-contacts",
    find: "source messages, links and background turns follow",
    replace: "source messages and links follow",
  },
  {
    source: "substrate-crm",
    find: "source messages, links and background turns follow",
    replace: "source messages and links follow",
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
    find: "- `download_file` saves the original under `.substrate/files/` in your working folder.\n- To deliver a generated file, create it inside your working folder, call `upload_file` with `requestId`, the file's full `path` and `contentType`, then pass its `file` locator in `reply.attachments` or to `attach_file`. Uploading alone publishes nothing. The limit is 5 MiB per file and 10 files per destination.\n- You can also reuse a readable attachment's locator with `reply.attachments` or `attach_file`. This shares the bytes with every destination reader, not just people who can open the source. Do it only when your owner asked for that sharing, and only in an interactive turn. Use returned destination locators for later reads.\n",
    replace:
      "- `get_file_url` returns a URL that downloads the original for about a minute. Fetch it at once, and never post the URL.\n- To deliver a file you made, call `create_upload` with `requestId`, `fileName`, `contentType` and `byteSize`, send PUT to `uploadUrl` with its `headers` and the bytes, call `complete_upload`, then pass its `file` locator in `reply.attachments`. Uploading alone publishes nothing. The limit is 5 MiB per file and 10 files per destination.\n- You can also reuse a readable attachment's locator in `reply.attachments`. This shares the bytes with every destination reader, not just people who can open the source. Do it only when your owner asked for that sharing. Use returned destination locators for later reads.\n",
  },
  {
    source: "substrate-messaging",
    find: ", to post outside the turn's own place, or to send files.",
    replace: ", to post outside the item's own thread, or to send files.",
  },
  {
    source: "substrate-messaging",
    find: '- To send a file, use `attachments` on `reply` with its file locator. For a generated file, first call `upload_file` with `requestId`, the file\'s full `path` and `contentType`. Never send a local path as if your owner could open it. An attachment-only reply sets `body: ""`.\n- Sharing a readable attachment gives all destination readers access to its bytes. Share only the files and audience your owner requested. Uploads and attachment sharing require an interactive turn.\n',
    replace:
      '- To send a file, use `attachments` on `reply` with its file locator. For a file you made, first upload it: `create_upload`, a PUT of the bytes to `uploadUrl`, then `complete_upload`. An attachment-only reply sets `body: ""`.\n- Sharing a readable attachment gives all destination readers access to its bytes. Share only the files and audience your owner requested.\n',
  },
  {
    source: "substrate-files",
    find: " attach_file explicitly shares bytes with a record's readers; use it only when the owner asks for that sharing.",
    replace: "",
  },
];

/**
 * Tools that external assistants cannot call: they need a live turn or the agent's own identity,
 * or they share records. The owner does these steps in Substrate. Deletions wait for the owner's
 * approval, as an agent's do; the decision arrives as an inbox item.
 */
const deniedTools: readonly ExternalSubstitution[] = [
  {
    source: "apps",
    find: "get_record, share_record, delete_records, link_records",
    replace: "get_record, delete_records, link_records",
  },
  {
    source: "substrate-records",
    find: "- One tool does each for every record type it supports: `archive_record { requestId, recordId, archived }`, `delete_records { requestId, recordType, recordIds }` and `share_record { requestId, recordId, actorId, level }`. Set `archived: false` to restore, and `level: null` to remove a person's access.\n",
    replace:
      "- `archive_record { requestId, recordId, archived }` archives every record type that supports it. Set `archived: false` to restore. `delete_records { requestId, recordType, recordIds }` deletes records of one type for good.\n",
  },
  {
    source: "substrate-records",
    find: "- A deletion always waits for your owner's approval. The call returns APPROVAL_PENDING, and the result arrives as a new item in a later turn. Do not retry it or work around it.\n- Sharing runs at once, but only in an interactive turn. Share and assign records only to people,",
    replace:
      "- A deletion always waits for your owner's approval. Pass the inbox item you work on as itemId to execute, so your owner sees the request in its thread. The call returns status approval_pending, and the decision arrives as an approval_result inbox item. Do not retry it or work around it.\n- Ask your owner to share a record in Substrate. Assign records only to people,",
  },
  {
    source: "substrate-messaging",
    find: "or the owner in `get_me`.",
    replace: "or your owner's in `get_overview`.",
  },
  {
    source: "substrate-messaging",
    find: '## New channels\n\n- When your owner asks for a new channel, call `create_channel` with `requestId` and `name`. Their request is the approval. First look for a channel with the same purpose: `search` with `match: "name"` and `type: "conversation"`.\n- Your owner becomes the channel\'s owner and first member. Put the people they name in `memberActorIds`, with actor IDs from `list_assignees`; only people of this workspace can join, never agents.\n- A channel is public unless you set `private: true`: everyone in the workspace can read a public one. Use private when your owner says so, or names a closed group for something confidential.\n- The new channel is empty. When your owner asks for a first message, post it with `reply`, `to.conversationId` and `topLevel: true`. Tell your owner the channel is ready and mention it as `@[channel:<conversationId>]`.\n- It runs at once, only in an interactive turn. You cannot add or remove members later, or delete a channel: your owner does that in Messages.\n',
    replace:
      "## New channels\n\nYou cannot create channels. Ask your owner to create one in Messages.\n",
  },
  {
    source: "substrate-messaging",
    find: '## Settling threads\n\n- When your owner says a thread is done, resolved or handled, call `settle_thread` with `requestId` and any message ID in the thread. Set `settled: false` to reopen it.\n- A settled thread folds into one row for everyone. Later replies keep it settled. `read_conversation` and `read_thread` show `settled` with who settled it and when.\n- Settling posts nothing: report it in your reply. Settle only threads your owner points to.\n\n## Moving messages\n\n- To move a whole thread to another channel, call `move_messages` with `requestId`, the root message ID in `messageIds`, `to: "channel"` and the channel\'s `conversationId` from `list_conversations`. Its replies move with it. Do not repost the messages with `reply`: a move keeps authors, times, reactions and files.\n- To regroup messages inside one conversation, use `to` "thread", "top_level" or "new_thread" instead.\n- Your owner approves each move before it runs. Tell your owner what you proposed in your reply.\n',
    replace:
      "## Settling and moving threads\n\nYou cannot settle threads or move messages. Ask your owner to do it in Messages. Do not repost messages with `reply` to move them.\n",
  },
  {
    source: "substrate-messaging",
    find: "- To fix a message you posted, call `edit_message` with `requestId`, its `messageId` and the complete new `body`. Do not post a second message to correct the first.\n- You can edit only your own messages. To respond to anyone else's message, use `reply`.\n- An edit notifies only people it newly mentions.\n",
    replace:
      "- You cannot edit a message. To correct one you posted, reply once with the correction.\n",
  },
  {
    source: "substrate-files",
    find: "Share a root with share_record. Nested items inherit access; share the returned accessEntityId instead.\nUse delete_records with recordType file or file_folder and recordIds for permanent deletion with owner approval. Empty a folder before deleting it. Deleting a saved file does not remove copies attached elsewhere.\n",
    replace:
      "Ask your owner to share files and folders in Substrate.\nUse delete_records with recordType file or file_folder and recordIds for permanent deletion with owner approval. Empty a folder before deleting it. Deleting a saved file does not remove copies attached elsewhere.\n",
  },
  {
    source: "substrate-tasks",
    find: "Share the project with them first (`share_record` with the project ID), when your owner asked for that, then assign.",
    replace: "Ask your owner to share the project with them in Substrate, then assign.",
  },
  {
    source: "substrate-tasks",
    find: "- `attach_file` with the task ID shares a message's file with everyone who can open the task. Use it only when your owner asks to attach the file to the task. It runs only in interactive turns.\n",
    replace: "",
  },
  {
    source: "substrate-tasks",
    find: '- `delete_records` with `recordType: "project"` needs owner access and archived projects. Archive them first.\n- `share_record` with a project ID gives a person `view`, `comment`, `edit` or `owner` access; `level: null` removes it. Use actor IDs from `get_record` detail.members or `list_assignees`.\n',
    replace:
      '- `delete_records` with `recordType: "project"` needs owner access and archived projects. Archive them first.\n- Ask your owner to share a project in Substrate.\n',
  },
  {
    source: "substrate-crm",
    find: ", and share or unshare a deal with `share_record` (level null removes access).",
    replace: ". Ask your owner to share a deal in Substrate.",
  },
  {
    source: "substrate-tables",
    find: "Row deletion uses delete_table_rows and waits for server-managed owner approval. share_record with the table ID changes direct human grants on the table and all rows; agents use their owner's access. Sharing runs at once, only in an interactive turn, when your owner asks for it. To delete a whole table, use delete_records with recordType table and its ID: the table goes with all its rows for good, it needs owner access, and it waits for your owner's approval.",
    replace:
      "Row deletion uses delete_table_rows and waits for your owner's approval. Ask your owner to share a table in Substrate. To delete a whole table, use delete_records with recordType table and its ID: the table goes with all its rows for good, it needs owner access, and it waits for your owner's approval.",
  },
];

/** Work arrives as inbox items, not turns, and so do answers to questions. */
const items: readonly ExternalSubstitution[] = [
  {
    source: "apps",
    find: "installs a substrate-* skill with its detailed workflow:",
    replace: "has a substrate-* skill with its detailed workflow. Load it with get_skill:",
  },
  {
    source: "substrate-messaging",
    find: "- Without a target, `reply` answers in the turn's thread; in a DM, in the thread of your owner's latest message. Use that for answers to your owner, answers to questions and follow-ups on existing work.\n- Set `topLevel: true` to post a new top-level message instead, for new work that stands on its own: an announcement your owner asks you to post, a new topic, or a finding that is not part of an existing thread. When unsure, reply in the thread.\n- A background turn without a thread, such as a routine run, posts its first reply at the top level without `topLevel`, and its later replies under it. Subscription reports stay in one thread.\n- Set `to` to post somewhere else you can access: `to.conversationId`, with `to.threadId` set to a root message ID to post in that thread, or `topLevel: true` for a new top-level message. `read_thread` returns the root as `root.id`.\n- A thread reply notifies the people already in the thread. A top-level message reaches every reader of the conversation.\n",
    replace:
      "- `reply` always posts in a thread, including in DMs. With `itemId` it uses the item's thread. You cannot post a top-level message.\n- Set `to` to post somewhere else you can access: `to.conversationId`, and `to.threadId` set to a root message ID to post in that thread. `read_thread` returns the root as `root.id`.\n- A thread reply notifies the people already in the thread.\n",
  },
  { source: "substrate-messaging", find: "the turn's thread", replace: "the item's thread" },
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
