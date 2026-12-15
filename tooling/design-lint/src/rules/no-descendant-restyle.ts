import { attribute, possibleStrings, type Rule, utilityParts } from "../ast.ts";

const CONTROL_SLOT =
  /\[data-slot(?:=|~=)["']?(?:button|input|textarea|select-trigger|combobox-trigger|toggle|toggle-group-item|checkbox|radio-group-item|switch|item)["']?\]/;
const ICON_SIZE = /\[data-size\^=["']?icon["']?\]/;
const APPEARANCE =
  /^(?:!?-?(?:size|h|min-h|max-h|p|px|py|pt|pr|pb|pl|ps|pe|rounded|bg|text|font|leading|tracking|shadow|ring|outline|opacity|fill|stroke|border)(?:-|$))/;

function targetsControl(variant: string) {
  if (!variant.startsWith("[&") || !variant.endsWith("]")) return false;
  const selector = variant.slice(1, -1);
  let depth = 0;
  let start = 0;
  let combinator = "";
  for (let index = 0; index < selector.length; index++) {
    const character = selector[index];
    if (character === "\\") {
      index++;
      continue;
    }
    if (character === "[" || character === "(") depth++;
    if (character === "]" || character === ")") depth--;
    if (depth === 0 && character && "_>+~".includes(character)) {
      start = index + 1;
      combinator = character;
    }
  }
  if (combinator !== "_" && combinator !== ">") return false;
  // Only the selector's final target counts. `[&_button_svg]` styles an icon.
  // A control inside :has() or :not() does not make the target a control.
  const target = selector.slice(start).split(":")[0] ?? "";
  return (
    /^(?:button|input|textarea|select)(?=$|[.[#])/.test(target) ||
    CONTROL_SLOT.test(target) ||
    ICON_SIZE.test(target)
  );
}

export const noDescendantRestyle: Rule = {
  meta: {
    type: "problem",
    docs: { description: "Keep nested control appearance and sizing in the shared control." },
    messages: {
      restyle:
        '"{{className}}" overrides a nested control\'s appearance or size. Prefer existing control props and composition. Keep only layout (width, alignment, spacing) on the parent. Get approval before adding a variant or size; do not add one just to bypass lint.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        for (const site of possibleStrings(attribute(node, "className")?.value)) {
          const className = site.value.split(/\s+/).find((token) => {
            const parts = utilityParts(token);
            const utility = (parts.at(-1) ?? "").replace(/^!|!$/g, "");
            if (/^text-(?:left|right|center|justify|start|end)$/.test(utility)) return false;
            return (
              parts.slice(0, -1).some(targetsControl) &&
              (APPEARANCE.test(utility) || /^(?:min-)?w-(?:[1-9]|\[)/.test(utility))
            );
          });
          if (className)
            context.report({ node: site.node, messageId: "restyle", data: { className } });
        }
      },
    };
  },
};
