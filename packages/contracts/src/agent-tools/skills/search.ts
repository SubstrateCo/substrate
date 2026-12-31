import type { HarnessSkill } from "../../harness-runtime/local.ts";

export const searchSkill: HarnessSkill = {
  id: "substrate-search",
  name: "substrate-search",
  description:
    "Use when a search finds nothing, to resolve the right record for a change or watch, to catch up on recent activity, or to read, download and send files. Covers how search matches, name search, following links from a result, files and access limits. One plain search needs no skill.",
  content: `# Substrate search

## Choose the right tool

| Goal | Tool |
| --- | --- |
| Find any searchable record by title or content | \`search { query }\` (it matches titles too) |
| Find words in messages | \`search { query }\`, or with \`type: "message"\` |
| Find a channel or record by part of its name | \`search { query, match: "name" }\` |
| See what happened recently | \`list_conversations\` with \`activeSince\`, then \`read_conversation\` with \`since\` |
| List or filter the records of one app | That app's list tool; see the app's skill |
| Find a person to assign | \`list_assignees\` |
| Find what a record is connected to | \`list_related { recordId, group?, cursor? }\` |
| Find what a message is about | \`records\` on each message in \`read_thread\` or \`read_conversation\` |
| Find a file, image or screenshot | \`attachments\` on messages and tasks, or \`list_files\` |
| Look at an image or read a text file | \`read_file\` with the file's \`file\` locator |
| Open another file type with your own tools | \`download_file\`, then the saved \`path\` |

## How search matches

- By default (\`match: "content"\`), \`search\` matches record titles, words in each record kind's content, and message text. Words match as whole words or the start of one.
- \`match: "name"\` matches the whole query as any part of a record title or conversation name, ignoring case. Only it finds conversations; only the default finds messages.
- Both cover every searchable record kind in enabled apps. They are keyword searches, not semantic searches. Use words that literally appear in what you want, not a description of it.
- DMs and group chats often have no name, so search does not find them by person. Use \`list_conversations\` with \`kind: "dm"\` or \`kind: "group"\`.
- Results are newest first, not ranked by relevance. Read several results before you decide which one is right.
- A query can have at most 200 characters.

## Strategy

1. Start with one to three distinctive words.
2. Leave \`type\` out unless the request clearly names one type. Keep it on follow-up searches.
3. Searches find contact records, not workspace actor identities. If you need a person to assign work to, use \`list_assignees\`; use \`list_conversations\` to find their chats.
4. If you get no results, try a shorter word or a synonym, then \`match: "name"\`, then a list tool.
5. Make several small searches instead of one long query.

## After a result

- Message: call \`read_thread\` with its \`id\`. This works for a reply too, and returns the whole thread. Each message lists the records it references in \`records\`.
- A record: call \`get_records { recordId }\`. The common header wraps the full type-specific payload in \`detail\`.
- Follow the IDs in \`records\` and \`detail.linked\` to read connected work. Use \`list_related\` for structure, contextual links and messages; page each group with its own cursor.
- Before a write or watch, match the record's type and identity to the owner's subject. A title that mentions the subject is insufficient. Resolve the subject with its own search or list tool.
- When the owner asks you to maintain a record, read it and update the relevant fields. Preserve unrelated facts. A status question or private FYI alone does not authorize sharing new details.

## Catching up

1. Call \`list_conversations\` with \`activeSince\`.
2. For each conversation, call \`read_conversation\` with \`since\`.
3. Items with \`includedBecause: "thread_activity"\` are older messages with new replies. Call \`read_thread\` to read the replies.
4. Text is cut when \`truncated\` is true. Call \`read_thread\` for the full text.

## Files

- Incoming messages, message reads and \`get_records\` list their files in \`attachments\`. A task created from a message also lists that message's files in \`sourceAttachments\`. Use \`list_files\` with \`recordId\` or \`conversationId\` to search one place.
- Each file has a \`file\` locator. Pass it unchanged to \`read_file\` or \`download_file\`. A file ID alone opens nothing: each read checks access to the message or task.
- \`read_file\` shows images and returns text in parts. For other types it returns \`unavailable\` with the reason. Report an unavailable file to your owner; do not say you saw it.
- \`download_file\` saves the original under \`.substrate/files/\` in your working folder.
- To deliver a generated file, create it inside your working folder, call \`upload_file\` with \`requestId\` and \`files: [{ path, contentType }]\`, then pass its returned \`files[0].file\` locator in \`reply.attachments\` or to \`attach_files\`. Uploading alone publishes nothing. The limit is 5 MiB per file and 10 files per destination.
- You can also reuse a readable attachment's locator with \`reply.attachments\` or \`attach_files\`. This shares the bytes with every destination reader, not just people who can open the source. Do it only when your owner asked for that sharing, in either work mode. Use returned destination locators for later reads.

## Access

- You see only what your owner can see. An empty result can mean "no access", not "does not exist".
- A \`NOT_FOUND\` error means the record does not exist or you cannot access it. Do not guess other IDs.
- Use only IDs that a tool returned. Never build an ID or infer access from a matching ID.

## Pages

Every list tool pages the same way. When \`nextCursor\` is not null, pass it as \`cursor\` with the same other inputs to get the next page. If you change any input, start again without a cursor.
`,
};
