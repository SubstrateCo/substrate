import { literalString, resolveVariable, type AstNode, type Context, type Rule } from "../ast.ts";
import { globMatcher } from "../layers/model.ts";
import { relative, sep } from "node:path";

export interface OwnedInsertsOptions {
  tables: Record<string, { files: string[]; use: string }>;
}

function importedTable(context: Context, table: AstNode) {
  const local = table.type === "MemberExpression" ? table.object : table;
  if (local.type !== "Identifier") return;
  const binding = resolveVariable(context, local, local.name)?.defs[0]?.node;
  if (table.type === "MemberExpression") {
    if (binding?.type !== "ImportNamespaceSpecifier") return;
    if (table.computed) return literalString(table.property);
    return table.property.type === "Identifier" ? table.property.name : undefined;
  }
  if (binding?.type === "ImportDefaultSpecifier") return local.name;
  if (binding?.type !== "ImportSpecifier") return;
  return binding.imported.type === "Identifier" ? binding.imported.name : binding.imported.value;
}

export function ownedInserts(root: string): Rule {
  return {
    meta: {
      type: "problem",
      docs: { description: "Insert into owned tables only through their owner." },
      messages: {
        owned:
          "Insert into `{{table}}` only through {{use}}. A direct insert skips the invariants that its owner enforces.",
      },
      schema: [
        {
          type: "object",
          properties: {
            tables: {
              type: "object",
              additionalProperties: {
                type: "object",
                properties: {
                  files: { type: "array", items: { type: "string" } },
                  use: { type: "string" },
                },
                required: ["files", "use"],
                additionalProperties: false,
              },
            },
          },
          required: ["tables"],
          additionalProperties: false,
        },
      ],
    },
    create(context) {
      // SAFETY: oxlint validates the options against the schema above before the rule runs.
      const options = (context.options[0] ?? { tables: {} }) as OwnedInsertsOptions;
      const file = relative(root, context.filename).split(sep).join("/");
      const owned = new Map(
        Object.entries(options.tables)
          .filter(([, owner]) => !globMatcher(owner.files)(file))
          .map(([table, owner]) => [table, owner.use]),
      );
      if (!owned.size) return {};
      return {
        CallExpression(node) {
          const { callee } = node;
          if (callee.type !== "MemberExpression" || callee.computed) return;
          if (callee.property.type !== "Identifier" || callee.property.name !== "insert") return;
          const table = node.arguments.at(0);
          const name = table && importedTable(context, table);
          if (!name) return;
          const use = owned.get(name);
          if (use) context.report({ node, messageId: "owned", data: { table: name, use } });
        },
      };
    },
  };
}
