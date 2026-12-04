import { referenceTokenPattern } from "@substrate/contracts/messaging/references";

import { transformText, type MarkdownNode } from "./transform-text";

export function remarkWorkspaceReferences() {
  return (tree: MarkdownNode) => {
    transformText(
      tree,
      (text) => {
        const nodes: MarkdownNode[] = [];
        let start = 0;
        for (const match of text.matchAll(referenceTokenPattern)) {
          if (match.index > start)
            nodes.push({ type: "text", value: text.slice(start, match.index) });
          nodes.push({
            type: "workspaceReference",
            data: {
              hName: "span",
              hProperties: {
                "data-reference-kind": match[1]!.toLowerCase(),
                "data-reference-id": match[2]!,
              },
            },
            children: [],
          });
          start = match.index + match[0].length;
        }
        if (start === 0) return undefined;
        if (start < text.length) nodes.push({ type: "text", value: text.slice(start) });
        return nodes;
      },
      (children) => {
        for (let i = 1; i < children.length; i++) {
          const previous = children[i - 1];
          const current = children[i];
          if (previous.type === "workspaceReference" && current.type === "text" && current.value)
            current.value = current.value.replace(/^[ \t]+(?=[,.;:!?])/, "");
        }
      },
    );
  };
}
