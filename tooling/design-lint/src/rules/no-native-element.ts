import { attribute, attributeString, elementImport, elementName, type Rule } from "../ast.ts";
import primitiveApi from "../primitive-api.json" with { type: "json" };

const ui = (component: string, file: string) => `<${component}> from "@/components/ui/${file}"`;
const HEADING = `${ui("Heading", "heading")} with a level and a variant (page, record, section, title, label, or inherit inside CardTitle and EmptyTitle)`;
const TABLE = '<AppTable> from "@/components/table/app-table"';

const REPLACEMENTS: Record<string, string> = {
  button: `${ui("Button", "button")}. For a click target without button chrome (a row or card target, a name that opens a card, a text-like action) use ${ui("Pressable", "pressable")}`,
  input: `${ui("Input", "input")}, ${ui("Checkbox", "checkbox")}, ${ui("RadioGroupItem", "radio-group")}, ${ui("Switch", "switch")}, or <DateField>. A raw input is only for type="hidden" and type="file"`,
  select: `${ui("Select", "select")} or ${ui("NativeSelect", "native-select")}`,
  option: ui("NativeSelectOption", "native-select"),
  optgroup: `${ui("SelectGroup", "select")} with ${ui("SelectLabel", "select")}`,
  textarea: ui("Textarea", "textarea"),
  label: `${ui("Label", "label")} (variant="caption" for a quiet label beside a compact control, variant="row" for a checkbox list row), or FieldLabel from "@/components/ui/field" for a form field or a choice card around a Field`,
  img: `${ui("Image", "image")}, which loads lazily, swaps darkSrc in dark mode, and shows a fallback when the source fails`,
  dialog: ui("Dialog", "dialog"),
  hr: ui("Separator", "separator"),
  pre: `${ui("CodeBlock", "code-block")} with CodeBlockContent (wrap, and a max-h-* cap for long output; variant="muted" for diagnostics)`,
  progress: `${ui("Progress", "progress")}. Leave out value while the work has no known end`,
  details: `${ui("Collapsible", "collapsible")} with CollapsibleTrigger and CollapsibleContent`,
  summary: `${ui("CollapsibleTrigger", "collapsible")} inside a Collapsible`,
  kbd: ui("Kbd", "kbd"),
  table: TABLE,
  thead: TABLE,
  tbody: TABLE,
  tfoot: TABLE,
  tr: TABLE,
  th: TABLE,
  td: TABLE,
  h1: HEADING,
  h2: HEADING,
  h3: HEADING,
  h4: HEADING,
  h5: HEADING,
  h6: HEADING,
};

const NATIVE_INPUT_TYPES = new Set(["hidden", "file"]);
const INPUT_REPLACEMENTS: Record<string, string> = {
  checkbox: ui("Checkbox", "checkbox"),
  radio: ui("RadioGroupItem", "radio-group"),
  range: ui("Slider", "slider"),
};

export const noNativeElement: Rule = {
  meta: {
    type: "problem",
    docs: { description: "Build views from the UI primitives instead of raw HTML controls." },
    messages: {
      native:
        "<{{tag}}> is a raw element, so it skips the primitive's styles, states, and accessibility. Use {{replacement}}. Native controls belong in src/components/ui/**.",
      missing:
        "<{{tag}}> bypasses the UI primitives. {{app}} has no local {{components}} primitive. Compose existing UI primitives, or get approval to add the missing primitive in src/components/ui/**. Do not import it from another app.",
    },
    schema: [
      {
        type: "object",
        properties: { app: { enum: ["web", "admin"] } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { app = "web" } = (context.options[0] ?? {}) as { app?: "web" | "admin" };
    const replacements =
      app === "admin"
        ? {
            ...REPLACEMENTS,
            button: ui("Button", "button"),
            input: ui("Input", "input"),
            label: `${ui("Label", "label")} or ${ui("FieldLabel", "field")}`,
          }
        : REPLACEMENTS;
    return {
      JSXOpeningElement(node) {
        const tag = elementName(node.name);
        const inputType = attributeString(node, "type") ?? "";
        let replacement = replacements[tag];
        if (tag === "input") {
          if (NATIVE_INPUT_TYPES.has(inputType)) return;
          replacement = INPUT_REPLACEMENTS[inputType] ?? replacement;
        }
        if (tag === "a") {
          if (attributeString(node, "target") !== "_blank") return;
          const parent = node.parent.parent;
          if (parent?.type === "JSXElement") {
            const opening = parent.openingElement;
            const imported = elementImport(context, opening);
            const asChild = attribute(opening, "asChild");
            const enabled =
              asChild &&
              (asChild.value === null ||
                (asChild.value.type === "JSXExpressionContainer" &&
                  asChild.value.expression.type === "Literal" &&
                  asChild.value.expression.value === true));
            if (
              enabled &&
              imported?.source === "@/components/ui/button" &&
              imported.name === "Button"
            )
              return;
          }
          replacement = `${ui("TextLink", "text-link")}, which opens a new tab with a safe rel`;
        }
        if (!replacement) return;
        const references = [
          ...replacement.matchAll(/<(\w+)> from "@\/components\/ui\/([^"]+)"/g),
        ].map(([, component, file]) => ({ component, file }));
        if (replacement === TABLE) references.push({ component: "Table", file: "table" });
        const missing = references
          .filter(({ component, file }) => {
            const key = `apps/${app}/src/components/ui/${file}.tsx`;
            const entries = primitiveApi[key as keyof typeof primitiveApi] as string[] | undefined;
            return !entries?.includes(`export | ${component}`);
          })
          .map(({ component }) => component);
        if (missing.length) {
          context.report({
            node,
            messageId: "missing",
            data: { tag, app, components: missing.join(", ") },
          });
          return;
        }
        context.report({ node, messageId: "native", data: { tag, replacement } });
      },
    };
  },
};
