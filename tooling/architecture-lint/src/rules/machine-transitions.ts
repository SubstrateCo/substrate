import {
  literalString,
  resolveVariable,
  type AstNode,
  type Context,
  type NodeOf,
  type Rule,
} from "../ast.ts";

interface EventRef {
  machine: string;
  event: string;
}

interface MachineTransitionsOptions {
  allStatusWrites?: boolean;
}

const MACHINE_DIR = "packages/contracts/src/agent-work/machines/";

function keyOf(node: AstNode): string | undefined {
  if (node.type === "Identifier") return `id:${node.name}`;
  const name = literalString(node);
  return name === undefined ? undefined : `name:${name}`;
}

function propertyName(node: AstNode): string | undefined {
  if (node.type !== "MemberExpression" || node.computed) return undefined;
  return node.property.type === "Identifier" ? node.property.name : undefined;
}

function eventField(node: AstNode, field: "to" | "from"): EventRef | undefined {
  if (propertyName(node) !== field || node.type !== "MemberExpression") return undefined;
  const events = node.object;
  if (events.type !== "MemberExpression") return undefined;
  const machines = events.object;
  if (propertyName(machines) !== "events" || machines.type !== "MemberExpression") return undefined;
  if (machines.object.type !== "Identifier") return undefined;
  const event = events.computed ? keyOf(events.property) : `name:${propertyName(events)}`;
  return event === undefined ? undefined : { machine: machines.object.name, event };
}

function fromCall(node: AstNode): EventRef | undefined {
  if (node.type !== "CallExpression" || propertyName(node.callee) !== "from") return undefined;
  const { callee } = node;
  if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return undefined;
  const argument = node.arguments.at(0);
  const event = argument && keyOf(argument);
  return event === undefined ? undefined : { machine: callee.object.name, event };
}

function constInit(context: Context, node: NodeOf<"Identifier">): AstNode | undefined {
  const variable = resolveVariable(context, node, node.name);
  if (!variable || variable.defs.length !== 1) return undefined;
  const def = variable.defs.at(0);
  if (def?.type !== "Variable") return undefined;
  const declarator = def.node;
  const declaration = declarator.parent;
  if (declarator.type !== "VariableDeclarator" || declaration?.type !== "VariableDeclaration")
    return undefined;
  return declaration.kind === "const" ? (declarator.init ?? undefined) : undefined;
}

function statusEvent(context: Context, value: AstNode): EventRef | undefined {
  if (value.type !== "Identifier") return eventField(value, "to");
  const init = constInit(context, value);
  return init && eventField(init, "to");
}

function checksFromStates(
  context: Context,
  where: NodeOf<"CallExpression">,
  event: EventRef,
): boolean {
  return where.arguments.some((child) => {
    if (child.type !== "CallExpression" || child.callee.type !== "Identifier") return false;
    if (child.callee.name === "and") return checksFromStates(context, child, event);
    const [column, states] = child.arguments;
    if (!column) return false;
    if (child.callee.name === "inStates" && propertyName(column) === "status" && states) {
      const from = fromCall(states) ?? eventField(states, "from");
      if (from?.machine === event.machine && from.event === event.event) return true;
    }
    const requestGuard = event.machine === "requestMachine" && child.callee.name === "answerableBy";
    if (requestGuard && child.arguments.length === 1 && keyOf(column) === event.event) {
      const binding = resolveVariable(context, child.callee, "answerableBy")?.defs[0]?.node;
      if (binding?.type !== "ImportSpecifier" || binding.imported.type !== "Identifier")
        return false;
      return (
        binding.imported.name === "answerableBy" &&
        binding.parent.type === "ImportDeclaration" &&
        /(?:^|\/)request-views(?:\.ts)?$/.test(binding.parent.source.value)
      );
    }
    return false;
  });
}

function chainedWhere(set: NodeOf<"CallExpression">) {
  const member = set.parent;
  if (propertyName(member) !== "where") return undefined;
  return member.parent?.type === "CallExpression" ? member.parent : undefined;
}

function statusWrite(context: Context, node: NodeOf<"CallExpression">) {
  const { callee } = node;
  if (propertyName(callee) !== "set" || callee.type !== "MemberExpression") return undefined;
  const updated = callee.object;
  if (updated.type !== "CallExpression" || propertyName(updated.callee) !== "update")
    return undefined;
  const values = node.arguments.at(0);
  if (values?.type !== "ObjectExpression") return undefined;
  for (const property of values.properties) {
    if (property.type !== "Property") continue;
    const key = property.key;
    if (key.type === "Identifier" && !property.computed) {
      if (key.name === "status") return property;
      continue;
    }
    const value = key.type === "Identifier" ? constInit(context, key) : key;
    if (value && literalString(value) === "status") return property;
  }
  return undefined;
}

const fromLabel = ({ machine, event }: EventRef) =>
  `${machine}.from(${event.startsWith("name:") ? `"${event.slice(5)}"` : event.slice(3)})`;

export const machineTransitions: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Write statuses only through a machine event's compare-and-set.",
    },
    messages: {
      notEvent: `This update writes \`status\` from a value that is not a machine event. Write \`<machine>.events.<event>.to\` (or a const holding it), and add the transition to the machine table in ${MACHINE_DIR} first.`,
      noWhere:
        "This update writes `{{machine}}` status without a `.where()`. Match the event's from states: `.where(and(..., inStates(table.status, {{from}})))`.",
      noFrom:
        "This update writes `{{machine}}` status, but its `.where()` does not check {{from}}. Match the event's from states with `inStates(table.status, {{from}})`.",
    },
    schema: [
      {
        type: "object",
        properties: { allStatusWrites: { type: "boolean" } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    // SAFETY: oxlint validates the options against the schema above before the rule runs.
    const options = (context.options[0] ?? {}) as MachineTransitionsOptions;
    return {
      CallExpression(node) {
        const status = statusWrite(context, node);
        if (!status) return;
        const event = statusEvent(context, status.value);
        if (!event) {
          if (options.allStatusWrites) context.report({ node: status, messageId: "notEvent" });
          return;
        }
        const data = { machine: event.machine, from: fromLabel(event) };
        const where = chainedWhere(node);
        if (!where) context.report({ node: status, messageId: "noWhere", data });
        else if (!checksFromStates(context, where, event))
          context.report({ node: status, messageId: "noFrom", data });
      },
    };
  },
};
