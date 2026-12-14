import { recognizeUrl } from "@substrate/contracts/urls";

import type { MarkdownNode } from "./transform-text";

/** Group adjacent bare links, with a four-card budget per message. Labelled links stay inline. */
export function remarkLinkPreviews() {
  return (tree: MarkdownNode) => {
    let count = 0;
    const hrefsOf = (node: MarkdownNode) => {
      if (node.type !== "paragraph") return null;
      const links: string[] = [];
      for (const child of node.children ?? []) {
        if ((child.type === "text" && !child.value?.trim()) || child.type === "break") continue;
        if (child.type !== "link" || !child.url || !recognizeUrl(child.url)) return null;
        if (child.children?.length !== 1 || child.children[0]?.value !== child.url) return null;
        links.push(child.url);
      }
      return links.length ? links : null;
    };
    const visit = (node: MarkdownNode) => {
      if (!node.children || ["blockquote", "list", "code"].includes(node.type)) return;
      const children: MarkdownNode[] = [];
      let group: MarkdownNode | undefined;
      let hrefs: string[] = [];
      for (const child of node.children) {
        const links = hrefsOf(child);
        const unique = links && [...new Set([...hrefs, ...links])];
        const added = unique ? unique.length - hrefs.length : 0;
        if (unique && count + added <= 4) {
          count += added;
          hrefs = unique;
          if (!group) {
            group = { type: "paragraph", children: [], data: { hName: "div" } };
            children.push(group);
          }
          group.data!.hProperties = { "data-link-previews": JSON.stringify(hrefs) };
        } else {
          group = undefined;
          hrefs = [];
          visit(child);
          children.push(child);
        }
      }
      node.children = children;
    };
    visit(tree);
  };
}
