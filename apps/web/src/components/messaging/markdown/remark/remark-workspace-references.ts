import { referenceTokenPattern } from "@substrate/contracts/messaging/references";

import { transformText, type MarkdownNode } from "./transform-text";

function groupReferencePunctuation(node: MarkdownNode) {
  if (!node.children || ["table", "tableRow", "tableCell"].includes(node.type)) return;
  for (const child of node.children) groupReferencePunctuation(child);
  const children: MarkdownNode[] = [];
  for (let i = 0; i < node.children.length; i++) {
    const reference = node.children[i]!;
    const next = node.children.at(i + 1);
    const punctuation =
      reference.type === "workspaceReference" && next?.type === "text"
        ? next.value?.match(/^[,.;:!?]+/)?.[0]
        : undefined;
    if (!punctuation || !next?.value) {
      children.push(reference);
      continue;
    }
    children.push({
      type: "referenceGroup",
      data: { hName: "span", hProperties: { "data-reference-group": "true" } },
      children: [
        reference,
        {
          type: "referencePunctuation",
          data: { hName: "span" },
          children: [{ type: "text", value: punctuation }],
        },
      ],
    });
    const remainder = next.value.slice(punctuation.length);
    if (remainder) children.push({ ...next, value: remainder });
    i++;
  }
  node.children = children;
}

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
        let previous = children[0];
        for (const current of children.slice(1)) {
          if (previous?.type === "workspaceReference" && current.type === "text" && current.value)
            current.value = current.value.replace(/^[ \t]+(?=[,.;:!?])/, "");
          previous = current;
        }
      },
    );
    groupReferencePunctuation(tree);
  };
}
