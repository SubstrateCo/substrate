type AskToDiscard = (names: readonly string[]) => Promise<boolean>;

type Draft = { ask: AskToDiscard; name?: string };

const drafts = new Set<Draft>();
type DraftSource = { entries: () => readonly (readonly [string, string])[] };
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

export function hasUnsavedDrafts() {
  return drafts.size > 0 || [...sources].some((source) => source.entries().length > 0);
}

export function registerUnsavedDraft(ask: AskToDiscard, name?: string) {
  const draft: Draft = { ask, name };
  drafts.add(draft);
  return () => {
    drafts.delete(draft);
  };
}

export function unsavedDraftNames() {
  return [
    ...new Set([
      ...[...drafts].flatMap((draft) => (draft.name ? [draft.name] : [])),
      ...[...sources].flatMap((source) => source.entries().map(() => "Message draft")),
    ]),
  ];
}

export async function confirmDiscardDrafts() {
  const first = [...drafts].at(0);
  if (!hasUnsavedDrafts()) return true;
  const ask = fallbackAsk ?? first?.ask;
  return ask ? ask(unsavedDraftNames()) : false;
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
