import { recognizeUrl, type RecognizedUrl } from "@substrate/contracts/urls";

import { find } from "linkifyjs";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/** Links are derived from current content, never a second source of stored relationships. */
export function contentLinks(body: string): RecognizedUrl[] {
  const tree = fromMarkdown(body, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const definitions = new Map<string, string>();
  const collectDefinitions = (node: (typeof tree)["children"][number] | typeof tree) => {
    if (node.type === "definition" && !definitions.has(node.identifier.toLowerCase()))
      definitions.set(node.identifier.toLowerCase(), node.url);
    if ("children" in node) for (const child of node.children) collectDefinitions(child);
  };
  collectDefinitions(tree);
  const links = new Map<string, RecognizedUrl>();
  const add = (href: string) => {
    const link = recognizeUrl(href);
    if (link) links.set(link.href, link);
  };
  const walk = (node: (typeof tree)["children"][number] | typeof tree) => {
    if (node.type === "code" || node.type === "inlineCode" || node.type === "image") return;
    let href: string | undefined;
    if (node.type === "link") {
      href = node.url;
    } else if (node.type === "linkReference") href = definitions.get(node.identifier.toLowerCase());
    if (href) {
      add(href);
      return;
    }
    if (node.type === "text")
      for (const match of find(node.value, { defaultProtocol: "https" }))
        if (match.type === "url") add(match.href);
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(tree);
  return [...links.values()];
}
