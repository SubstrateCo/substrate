import type { Rule } from "./ast.ts";

export const scopedDisable: Rule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      blanket: "Name the rules to disable; blanket lint disables are not allowed in the renderer.",
      scoped:
        "Disable design/shadcn rules on one line only, with a reason: oxlint-disable-next-line <rule> -- <reason>.",
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const directive = /^\s*(?:oxlint|eslint)-disable(-next-line|-line)?\b([\s\S]*)$/.exec(
            comment.value.replace(/^\s*\* ?/gm, ""),
          );
          if (!directive) continue;
          const [, scope, text = ""] = directive;
          const separator = text.indexOf("--");
          const rules = (separator === -1 ? text : text.slice(0, separator)).trim();
          const reason = separator === -1 ? "" : text.slice(separator + 2).trim();
          if (!rules) {
            context.report({ loc: comment.loc, messageId: "blanket" });
          } else if (
            rules.split(/[\s,]+/).some((rule) => /^(?:design|shadcn)\//.test(rule)) &&
            (!scope || !reason)
          ) {
            context.report({ loc: comment.loc, messageId: "scoped" });
          }
        }
      },
    };
  },
};
