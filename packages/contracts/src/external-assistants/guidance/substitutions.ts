/**
 * Exact-text changes that adapt the internal agents' skills and app section for external
 * assistants. An external assistant has no local folder, no turns and no approval flow, so the
 * passages about those go. The source texts stay unchanged; a test fails when a find no longer
 * occurs in its source. Each change replaces every occurrence of find.
 */
export interface ExternalSubstitution {
  /** A skill name, or "apps" for the "Apps in this workspace" section of the instructions. */
  source: string;
  find: string;
  replace: string;
}

const interactiveTurnsOnly: readonly ExternalSubstitution[] = [
  {
    source: "substrate-records",
    find: "Sharing runs at once, but only in an interactive turn. ",
    replace: "Sharing runs at once. ",
  },
  {
    source: "substrate-search",
    find: ", and only in an interactive turn",
    replace: "",
  },
  {
    source: "substrate-messaging",
    find: "It runs at once, only in an interactive turn.",
    replace: "It runs at once.",
  },
  {
    source: "substrate-messaging",
    find: " Uploads and attachment sharing require an interactive turn.",
    replace: "",
  },
  { source: "substrate-tasks", find: " It runs only in interactive turns.", replace: "" },
  {
    source: "substrate-tasks",
    find: "- In an interactive turn, post in it with",
    replace: "- Post in it with",
  },
  { source: "substrate-crm", find: " These run only in interactive turns.", replace: "" },
  {
    source: "substrate-tables",
    find: "Sharing runs at once, only in an interactive turn, when your owner asks for it.",
    replace: "Sharing runs at once, when your owner asks for it.",
  },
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

/** Files move only by locator: there is no local folder to upload from or download to. */
const localFiles: readonly ExternalSubstitution[] = [
  {
    source: "apps",
    find: "uses a locator from upload_file or a readable attachment",
    replace: "uses the locator of a readable attachment",
  },
  {
    source: "substrate-files",
    find: "Upload a generated local file with upload_file, then save_file to keep it in Files. An upload alone is temporary.\n",
    replace: "",
  },
  {
    source: "substrate-search",
    find: "read, download and send files",
    replace: "read and send files",
  },
  {
    source: "substrate-search",
    find: "| Open another file type with your own tools | `download_file`, then the saved `path` |\n",
    replace: "",
  },
  {
    source: "substrate-search",
    find: "Pass it unchanged to `read_file` or `download_file`.",
    replace: "Pass it unchanged to `read_file`.",
  },
  {
    source: "substrate-search",
    find: "- `download_file` saves the original under `.substrate/files/` in your working folder.\n- To deliver a generated file, create it inside your working folder, call `upload_file` with `requestId`, the file's full `path` and `contentType`, then pass its `file` locator in `reply.attachments` or to `attach_file`. Uploading alone publishes nothing. The limit is 5 MiB per file and 10 files per destination.\n",
    replace: "",
  },
  {
    source: "substrate-messaging",
    find: "For a generated file, first call `upload_file` with `requestId`, the file's full `path` and `contentType`. Never send a local path as if your owner could open it. ",
    replace: "",
  },
];

/** Work arrives as inbox items, not turns, and questions are plain replies. */
const items: readonly ExternalSubstitution[] = [
  {
    source: "apps",
    find: "installs a substrate-* skill with its detailed workflow:",
    replace: "has a substrate-* skill with its detailed workflow. Load it with get_skill:",
  },
  { source: "substrate-messaging", find: "the turn's thread", replace: "the item's thread" },
  {
    source: "substrate-messaging",
    find: "- Set `ask` on `reply`: one clear `question`, with `options` when the choices are known. Set `multiSelect` to allow several options, and `allowCustom` to allow a typed answer.\n- Then end your turn. The answer comes back as a new item in a later turn.\n",
    replace:
      "- Ask in a normal reply: one clear question, with the options when the choices are known.\n- Your owner's answer arrives as a new inbox item.\n",
  },
  {
    source: "substrate-records",
    find: "- A deletion always waits for your owner's approval. The call returns APPROVAL_PENDING, and the result arrives as a new item in a later turn. Do not retry it or work around it.\n",
    replace:
      "- A deletion needs your owner's approval, so it is not offered to you. Tell your owner to delete the record in Substrate.\n",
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
  ...items,
];

/** The text of source with its substitutions applied. */
export function adaptForExternal(source: string, text: string): string {
  return externalSubstitutions
    .filter((substitution) => substitution.source === source)
    .reduce((adapted, { find, replace }) => adapted.split(find).join(replace), text);
}
