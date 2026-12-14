import { attribute, elementName, possibleStrings, type Rule, utilityParts } from "../ast.ts";

function buttonChrome(value: string) {
  const parts = value.split(/\s+/).map(utilityParts);
  const utilities = parts.map((token) => token.at(-1) ?? "");
  // Cards use padding too. Require a compact control size or both padding axes.
  // Hover-only feedback also belongs on unstyled affordances and filter segments.
  const defaultSurface = parts.some(
    (token) =>
      token.length === 1 &&
      !/^!?bg-transparent!?$/.test(token[0] ?? "") &&
      /^(?:!?)(?:bg-|border(?:-|$)|shadow(?:-|$))/.test(token[0] ?? ""),
  );
  return (
    defaultSurface &&
    (utilities.some((token) => /^!?(?:h|size)-(?:\d|px|\[)/.test(token)) ||
      (utilities.some((token) => /^!?px-/.test(token)) &&
        utilities.some((token) => /^!?py-/.test(token))))
  );
}

export const noAdhocControl: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Use shared buttons and item buttons instead of rebuilding control chrome.",
    },
    messages: {
      pressable:
        '<Pressable> recreates button chrome with surface and sizing classes. Use <Button> from "@/components/ui/button" (or <IconAction> for an icon action). Keep Pressable for unstyled row/card targets; compose segmented filter controls with the shared filter shell.',
      item: 'This raw button restyles <Item asChild>. Use <ItemButton> from "@/components/layout/item-button" so row interaction, focus, and hover styles stay shared. Keep layout classes on Item.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const name = elementName(node.name);
        if (name !== "Pressable" && name !== "button") return;
        const sites = possibleStrings(attribute(node, "className")?.value);
        if (name === "Pressable") {
          if (sites.some((site) => buttonChrome(site.value)))
            context.report({ node, messageId: "pressable" });
          return;
        }
        const parent = node.parent.parent;
        if (
          parent?.type !== "JSXElement" ||
          elementName(parent.openingElement.name) !== "Item" ||
          !attribute(parent.openingElement, "asChild")
        )
          return;
        if (
          sites.some((site) =>
            site.value.split(/\s+/).some((token) => {
              const utility = utilityParts(token).at(-1) ?? "";
              if (/^!?text-(?:left|right|center|justify|start|end)$/.test(utility)) return false;
              return /^(?:!?)(?:bg-|border(?:-|$)|rounded(?:-|$)|shadow(?:-|$)|ring(?:-|$)|outline(?:-|$)|p[xytblrse]?-|h-|size-|text-|font-)/.test(
                utility,
              );
            }),
          )
        )
          context.report({ node, messageId: "item" });
      },
    };
  },
};
