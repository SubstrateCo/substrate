import { recognizeUrl } from "@substrate/contracts/urls";

import type { MarkdownNode } from "./transform-text";

/** Only the first two standalone recognized links expand; long messages stay scannable. */
export function remarkLinkPreviews() {
  return (tree: MarkdownNode) => {
    let count = 0;
    const visit = (node: MarkdownNode) => {
      const link =
        node.type === "paragraph" && node.children?.length === 1 ? node.children[0] : undefined;
      if (link?.type === "link" && link.url && count < 2) {
        const recognized = recognizeUrl(link.url);
        if (recognized && recognized.provider !== "web") {
          count++;
          node.data = {
            ...node.data,
            hProperties: { ...node.data?.hProperties, "data-link-preview": "true" },
          };
        }
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}
