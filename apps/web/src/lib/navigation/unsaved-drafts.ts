import { hasSavedDrafts } from "../saved-drafts";

type AskToDiscard = (names: readonly string[]) => Promise<boolean>;

type Draft = { ask: AskToDiscard; name?: string; panel: boolean };

const drafts = new Set<Draft>();
type DraftSource = {
  entries: () => readonly (readonly [string, string])[];
  unsavedEntries?: () => readonly (readonly [string, string])[];
  flush?: () => Promise<void>;
};
const sources = new Set<DraftSource>();
let fallbackAsk: AskToDiscard | undefined;

export function registerDraftSource(source: DraftSource) {
  sources.add(source);
  return () => {
    sources.delete(source);
  };
}

export function registerDraftConfirmation(ask: AskToDiscard) {
  fallbackAsk = ask;
  return () => {
    if (fallbackAsk === ask) fallbackAsk = undefined;
  };
}

export function messageDraftText() {
  return [...sources].flatMap((source) => source.entries().map(([, text]) => text)).join("\n\n");
}

function hasUnsavedDrafts() {
  return (
    drafts.size > 0 ||
    [...sources].some((source) => (source.unsavedEntries?.() ?? source.entries()).length > 0)
  );
}

export function registerUnsavedDraft(ask: AskToDiscard, name?: string, panel = false) {
  const draft: Draft = { ask, name, panel };
  drafts.add(draft);
  return () => {
    drafts.delete(draft);
  };
}

export function unsavedDraftNames() {
  return [
    ...new Set([
      ...[...drafts].flatMap((draft) => (draft.name ? [draft.name] : [])),
      ...[...sources].flatMap((source) =>
        (source.unsavedEntries?.() ?? source.entries()).map(() => "Message draft"),
      ),
    ]),
  ];
}

export async function confirmDiscardDrafts(reason?: "sign-out", accountName?: string) {
  await Promise.all([...sources].map(async (source) => source.flush?.()));
  const first = [...drafts].at(0);
  const purge =
    reason === "sign-out" &&
    ([...sources].some((source) => source.entries().length > 0) || (await hasSavedDrafts()));
  if (!purge && !hasUnsavedDrafts()) return true;
  const ask = fallbackAsk ?? first?.ask;
  const names = unsavedDraftNames();
  if (reason === "sign-out" && accountName) names.push(`Sign out ${accountName}`);
  if (purge)
    names.push(
      "Saved message drafts for all accounts in all workspaces on this device, including drafts not open here",
    );
  return ask ? ask(names) : false;
}

export async function confirmDiscardPanelDrafts() {
  const panels = [...drafts].filter((draft) => draft.panel);
  const first = panels.at(0);
  if (!first) return true;
  return first.ask([...new Set(panels.flatMap((draft) => (draft.name ? [draft.name] : [])))]);
}

export async function leaveDocument(
  destination: string | null,
  prepare?: () => Promise<void>,
  location?: Pick<Location, "assign" | "reload">,
) {
  if (!(await confirmDiscardDrafts())) return false;
  await prepare?.();
  const document = location ?? window.location;
  if (destination === null) document.reload();
  else document.assign(destination);
  return true;
}
