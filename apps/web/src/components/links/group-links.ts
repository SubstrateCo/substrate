import { recognizeUrl, type RecognizedUrl } from "@substrate/contracts/urls";

/** First-seen site order, then authored order within each site. Provider aliases share a group. */
export function groupLinks(hrefs: string[]): RecognizedUrl[] {
  const groups = new Map<string, RecognizedUrl[]>();
  for (const href of new Set(hrefs)) {
    const link = recognizeUrl(href);
    if (!link) continue;
    const key = ["youtube", "x"].includes(link.provider)
      ? link.provider
      : link.hostname.replace(/^www\./, "");
    const group = groups.get(key) ?? [];
    group.push(link);
    groups.set(key, group);
  }
  return [...groups.values()].flat();
}
