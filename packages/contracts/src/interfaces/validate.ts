import { retiredToolHint } from "../agent-tools/tools/retired.ts";
import type { JsonValue } from "../harness-runtime/mcp/tools.ts";
import { interfaceTools, isInterfaceTool } from "./calls.ts";
import { builtInInterfaceActions, interfaceCatalog, isInterfaceComponent } from "./catalog.ts";
import type { InterfaceDefinition } from "./definition.ts";
import { hostAllowed } from "./runtime.ts";
import { z } from "zod";

interface InterfaceIssue {
  path: string;
  message: string;
}

const expressionKeys = new Set([
  "$state",
  "$item",
  "$index",
  "$bindState",
  "$bindItem",
  "$cond",
  "$template",
]);
const componentNames = Object.keys(interfaceCatalog).join(", ");
const propExpression = z
  .record(z.string(), z.json())
  .refine((value) => Object.keys(value).some((key) => expressionKeys.has(key)));
const computedExpression = z.object({ $computed: z.json() });
const actionBinding = z.looseObject({ action: z.string() });
const actionBindings = z.union([actionBinding, z.array(actionBinding)]);

/** A dynamic prop value that the renderer resolves from state or the current repeat item. */
function isPropExpression(value: JsonValue) {
  return propExpression.safeParse(value).success;
}

function zodMessage(error: z.ZodError) {
  const issue = error.issues.at(0);
  if (!issue) return "Invalid value.";
  const at = issue.path.length ? ` at ${issue.path.join(".")}` : "";
  return `${issue.message}${at}`;
}

function bindingIssues(
  path: string,
  bindings: JsonValue,
  actions: ReadonlySet<string>,
  issues: InterfaceIssue[],
) {
  const parsed = actionBindings.safeParse(bindings);
  if (!parsed.success) {
    issues.push({ path, message: 'Bind an event as { "action": "<name>", "params": { ... } }.' });
    return;
  }
  for (const binding of Array.isArray(parsed.data) ? parsed.data : [parsed.data])
    if (!actions.has(binding.action))
      issues.push({
        path,
        message: `Unknown action "${binding.action}". Use a script action from scripts.actions or one of: ${Object.keys(builtInInterfaceActions).join(", ")}.`,
      });
}

function elementIssues(definition: InterfaceDefinition, issues: InterfaceIssue[]) {
  const { elements } = definition.spec;
  const actions = new Set([
    ...Object.keys(builtInInterfaceActions),
    ...Object.keys(definition.scripts.actions),
  ]);
  for (const [key, element] of Object.entries(elements)) {
    const path = `spec.elements.${key}`;
    if (!isInterfaceComponent(element.type)) {
      issues.push({
        path: `${path}.type`,
        message: `Unknown component "${element.type}". Use one of: ${componentNames}.`,
      });
      continue;
    }
    const component = interfaceCatalog[element.type];
    const fields: Record<string, z.ZodType> = component.props.shape;
    for (const [prop, value] of Object.entries(element.props)) {
      const field = Object.hasOwn(fields, prop) ? fields[prop] : undefined;
      if (!field) {
        const allowed = Object.keys(fields);
        issues.push({
          path: `${path}.props.${prop}`,
          message: allowed.length
            ? `${element.type} has no prop "${prop}". Use: ${allowed.join(", ")}.`
            : `${element.type} takes no props.`,
        });
        continue;
      }
      if (computedExpression.safeParse(value).success) {
        issues.push({
          path: `${path}.props.${prop}`,
          message:
            "$computed is not available. Compute the value in a script and read it with $state.",
        });
        continue;
      }
      if (isPropExpression(value)) continue;
      const parsed = field.safeParse(value);
      if (!parsed.success)
        issues.push({ path: `${path}.props.${prop}`, message: zodMessage(parsed.error) });
      if (element.type === "Image" && prop === "source") {
        const source = interfaceCatalog.Image.props.shape.source.safeParse(value);
        if (source.success && "url" in source.data) {
          const { hostname } = new URL(source.data.url);
          if (!hostAllowed(definition.network.hosts, hostname))
            issues.push({
              path: `${path}.props.source`,
              message: `List ${hostname} in network.hosts to load this image.`,
            });
        }
      }
    }
    for (const [prop, field] of Object.entries(fields))
      if (!(prop in element.props) && !field.safeParse(undefined).success)
        issues.push({ path: `${path}.props.${prop}`, message: `${element.type} needs ${prop}.` });
    if (element.children.length && !component.children)
      issues.push({ path: `${path}.children`, message: `${element.type} cannot have children.` });
    for (const child of element.children)
      if (!Object.hasOwn(elements, child))
        issues.push({ path: `${path}.children`, message: `No element has the key "${child}".` });
    for (const [event, bindings] of Object.entries(element.on ?? {})) {
      if (!component.events.some((name) => name === event)) {
        issues.push({
          path: `${path}.on.${event}`,
          message: component.events.length
            ? `${element.type} fires only: ${component.events.join(", ")}.`
            : `${element.type} fires no events.`,
        });
        continue;
      }
      bindingIssues(`${path}.on.${event}`, bindings, actions, issues);
    }
    for (const [statePath, bindings] of Object.entries(element.watch ?? {})) {
      if (!statePath.startsWith("/"))
        issues.push({ path: `${path}.watch`, message: "Watch a state path such as /filter." });
      bindingIssues(`${path}.watch.${statePath}`, bindings, actions, issues);
    }
    if (element.repeat && !element.repeat.statePath.startsWith("/"))
      issues.push({
        path: `${path}.repeat.statePath`,
        message: "Repeat over a state array path such as /rows.",
      });
  }
}

function treeIssues(definition: InterfaceDefinition, issues: InterfaceIssue[]) {
  const { root, elements } = definition.spec;
  if (!Object.hasOwn(elements, root)) {
    issues.push({ path: "spec.root", message: `No element has the root key "${root}".` });
    return;
  }
  const childrenOf = new Map(Object.entries(elements).map(([key, item]) => [key, item.children]));
  const seen = new Set<string>();
  const stack = [root];
  for (let key = stack.pop(); key !== undefined; key = stack.pop()) {
    const children = childrenOf.get(key);
    if (!children) continue;
    if (seen.has(key)) {
      issues.push({
        path: `spec.elements.${key}`,
        message:
          "An element can have only one parent, and children cannot loop back to an ancestor.",
      });
      continue;
    }
    seen.add(key);
    stack.push(...children);
  }
  for (const key of Object.keys(elements))
    if (!seen.has(key))
      issues.push({
        path: `spec.elements.${key}`,
        message: "This element is not reachable from the root. Add it as a child or remove it.",
      });
}

/** Every script with the path that names it in issues. */
export function interfaceScriptSources(definition: InterfaceDefinition) {
  const load = definition.scripts.load
    ? [{ path: "scripts.load", source: definition.scripts.load }]
    : [];
  return [
    ...load,
    ...Object.entries(definition.scripts.actions).map(([name, source]) => ({
      path: `scripts.actions.${name}`,
      source,
    })),
  ];
}

function scriptIssues(definition: InterfaceDefinition, issues: InterfaceIssue[]) {
  for (const { path, source } of interfaceScriptSources(definition)) {
    for (const match of source.matchAll(/\bsubstrate\s*(\.\s*([A-Za-z_$][\w$]*)|\[)/g)) {
      const tool = match[2];
      if (!tool) {
        issues.push({ path, message: "Call tools by name, as substrate.<tool>(input)." });
        continue;
      }
      if (!isInterfaceTool(tool))
        issues.push({
          path,
          message:
            retiredToolHint(tool) ??
            `substrate.${tool} is not available to interfaces. Use one of: ${interfaceTools.join(", ")}.`,
        });
    }
    if (/\bhttp\s*\.\s*fetch\b/.test(source) && definition.network.hosts.length === 0)
      issues.push({
        path,
        message: "This script calls http.fetch. List every host it fetches in network.hosts.",
      });
  }
}

/**
 * Every problem in the spec and in how scripts use tools and the web, in a stable order. The
 * server also compiles each script, which needs the interpreter, so that check is not here.
 */
export function interfaceIssues(definition: InterfaceDefinition): InterfaceIssue[] {
  const issues: InterfaceIssue[] = [];
  treeIssues(definition, issues);
  elementIssues(definition, issues);
  scriptIssues(definition, issues);
  return issues;
}

export function formatInterfaceIssues(issues: readonly InterfaceIssue[], limit = 20) {
  const shown = issues.slice(0, limit).map((issue) => `- ${issue.path}: ${issue.message}`);
  const more = issues.length > limit ? [`- and ${issues.length - limit} more`] : [];
  return [`The interface definition has ${issues.length} problem(s):`, ...shown, ...more].join(
    "\n",
  );
}
