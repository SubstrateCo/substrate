import {
  memberPath,
  resolveVariable,
  type AstNode,
  type Context,
  type NodeOf,
  type Rule,
} from "../ast.ts";

type Call = NodeOf<"CallExpression">;

function subject(call: Call) {
  if (call.callee.type !== "MemberExpression") return;
  const expect = call.callee.object;
  if (expect.type !== "CallExpression" || memberPath(expect.callee) !== "expect") return;
  return expect.arguments[0];
}

function same(left: AstNode | undefined, right: AstNode | undefined) {
  if (!left || !right) return false;
  if (left.type === "Literal" && right.type === "Literal") return left.value === right.value;
  const path = memberPath(left);
  return !path.includes("()") && path === memberPath(right);
}

function initializer(context: Context, node: NodeOf<"Identifier">) {
  const def = resolveVariable(context, node, node.name)?.defs[0];
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator") return;
  const declaration = def.node.parent;
  if (declaration.type !== "VariableDeclaration" || declaration.kind !== "const") return;
  if (def.node.id.type !== "Identifier") return;
  return def.node.init ?? undefined;
}

function immediateCacheRead(call: Call, read: Call, expected: AstNode) {
  const statement = call.parent;
  if (
    statement.type !== "ExpressionStatement" ||
    (statement.parent.type !== "BlockStatement" && statement.parent.type !== "Program")
  )
    return false;
  const body = statement.parent.body;
  const write = body[body.indexOf(statement) - 1];
  if (write?.type !== "ExpressionStatement" || write.expression.type !== "CallExpression")
    return false;
  const set = write.expression;
  return (
    set.callee.type === "MemberExpression" &&
    read.callee.type === "MemberExpression" &&
    memberPath(set.callee).endsWith(".setQueryData") &&
    same(set.callee.object, read.callee.object) &&
    same(set.arguments[0], read.arguments[0]) &&
    same(set.arguments[1], expected)
  );
}

export const noTrivialAssertions: Rule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      self: "Both sides are identical. Check the result against an independent expectation.",
      roundTrip: "This only checks that parsing returns the input. Assert a product outcome.",
      cache: "This only reads back the cache entry just written. Exercise a product update.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const value = subject(node);
        const expected = node.arguments[0];
        if (
          !value ||
          !expected ||
          !/\.(toBe|toEqual|toStrictEqual|toMatchObject)$/.test(memberPath(node.callee))
        )
          return;
        // Two reads of the same property can invoke a getter twice.
        if ((value.type === "Identifier" || value.type === "Literal") && same(value, expected))
          context.report({ node, messageId: "self" });
        const actual = value.type === "Identifier" ? initializer(context, value) : value;
        if (actual?.type !== "CallExpression") return;
        const path = memberPath(actual.callee);
        const arg = actual.arguments[0];
        if (
          value === actual &&
          path.endsWith(".getQueryData") &&
          immediateCacheRead(node, actual, expected)
        )
          context.report({ node, messageId: "cache" });
        if (!path.endsWith(".parse") || path === "Date.parse") return;
        const input =
          path === "JSON.parse" &&
          arg?.type === "CallExpression" &&
          memberPath(arg.callee) === "JSON.stringify"
            ? arg.arguments[0]
            : arg;
        if (same(input, expected)) context.report({ node, messageId: "roundTrip" });
      },
    };
  },
};

function parses(context: Context, node: AstNode | undefined, depth = 0): boolean {
  if (!node || depth > 8) return false;
  const follow = (value: AstNode | undefined) => parses(context, value, depth + 1);
  if (node.type === "MemberExpression") return follow(node.object);
  if (node.type === "AwaitExpression") return follow(node.argument);
  if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression")
    return follow(node.body ?? undefined);
  if (node.type === "BlockStatement" && node.body.length === 1) {
    const statement = node.body[0]!;
    if (statement.type === "ReturnStatement") return follow(statement.argument ?? undefined);
    if (statement.type === "ExpressionStatement") return follow(statement.expression);
  }
  if (node.type === "Identifier") return follow(initializer(context, node));
  if (node.type !== "CallExpression") return false;
  if (node.callee.type === "Identifier") return follow(node.callee);
  const path = memberPath(node.callee);
  return (
    /\.(safeParse|parse)(Async)?$/.test(path) &&
    !/^(JSON|Date|path|url)\./.test(path) &&
    node.arguments[0]?.type !== "AwaitExpression"
  );
}

export const schemaOnlyTest: Rule = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: {
      schemaOnly:
        "Every assertion checks parsing. Remove schema restatements; keep custom rules and trust boundaries.",
    },
  },
  create(context) {
    const tests = new Map<Call, boolean[]>();
    return {
      CallExpression(node) {
        const callee = node.callee.type === "CallExpression" ? node.callee.callee : node.callee;
        if (/^(test|it)(\.(each|only|skip|concurrent))*$/.test(memberPath(callee))) {
          tests.set(node, []);
          return;
        }
        if (!tests.size || memberPath(node.callee) !== "expect") return;
        for (const assertions of tests.values())
          assertions.push(parses(context, node.arguments[0]));
      },
      "CallExpression:exit"(node) {
        const assertions = tests.get(node);
        if (!assertions) return;
        tests.delete(node);
        if (assertions.length && assertions.every(Boolean))
          context.report({ node: node.callee, messageId: "schemaOnly" });
      },
    };
  },
};
