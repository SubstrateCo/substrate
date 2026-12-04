export type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
  data?: { hName?: string; hProperties?: Record<string, string> };
};

export function transformText(
  node: MarkdownNode,
  transform: (text: string) => MarkdownNode[] | undefined,
  afterChildren?: (children: MarkdownNode[]) => void,
) {
  if (
    ["code", "inlineCode", "link", "linkReference", "image", "imageReference"].includes(node.type)
  )
    return;
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === "text" && child.value) return transform(child.value) ?? [child];
    transformText(child, transform, afterChildren);
    return [child];
  });
  afterChildren?.(node.children);
}
