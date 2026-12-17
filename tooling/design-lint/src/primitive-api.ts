import { posix } from "node:path";
import { parseSync, visitorKeys, type Node } from "oxc-parser";

export type PrimitiveSource = { path: string; text: string };
export const primitiveRoots = ["apps/admin/src/components/ui/", "apps/web/src/components/ui/"];
export const manifestPath = "tooling/design-lint/src/primitive-api.json";

function walk(node: Node, visit: (node: Node, parents: Node[]) => void, parents: Node[] = []) {
  visit(node, parents);
  const fields = node as unknown as Record<string, unknown>;
  for (const key of visitorKeys[node.type] ?? []) {
    const children = fields[key];
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child && typeof child === "object" && "type" in child)
        walk(child as Node, visit, [...parents, node]);
    }
  }
}

function name(node: Node | null | undefined): string | undefined {
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "Literal") return String(node.value);
  return undefined;
}

function unwrap(node: Node): Node {
  if (
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression"
  )
    return unwrap(node.expression);
  return node;
}

function moduleTarget(from: string, target: string) {
  if (target.startsWith(".")) return posix.normalize(posix.join(posix.dirname(from), target));
  if (target.startsWith("@/"))
    return `${from.split("/").slice(0, 2).join("/")}/src/${target.slice(2)}`;
  return target;
}

/** A conservative syntactic budget: all local handwritten prop declarations count,
 * including private helpers, so moving a public prop behind an alias cannot hide it. */
export function inventoryPrimitiveApi(sources: PrimitiveSource[]): string[] {
  const implementations = sources.filter((source) => !/\.(test|spec)\.tsx?$/.test(source.path));
  const files = implementations.map((source) => {
    const parsed = parseSync(source.path, source.text);
    if (parsed.errors.length)
      throw new Error(`${source.path}: ${parsed.errors.map((error) => error.message).join("; ")}`);
    const bindings = new Map<string, Node>();
    const imports = new Map<string, { target: string; imported: string }>();
    const factories = new Set<string>();
    const namespaces = new Set<string>();
    walk(parsed.program, (node) => {
      if (node.type === "TSTypeAliasDeclaration") bindings.set(node.id.name, node.typeAnnotation);
      if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init)
        bindings.set(node.id.name, node.init);
      if (node.type !== "ImportDeclaration") return;
      for (const specifier of node.specifiers) {
        if (specifier.type === "ImportSpecifier") {
          const imported = name(specifier.imported)!;
          imports.set(specifier.local.name, { target: node.source.value, imported });
          if (node.source.value === "class-variance-authority" && imported === "cva")
            factories.add(specifier.local.name);
        } else if (
          specifier.type === "ImportNamespaceSpecifier" &&
          node.source.value === "class-variance-authority"
        ) {
          namespaces.add(specifier.local.name);
        }
      }
    });
    return { ...source, parsed, bindings, imports, factories, namespaces };
  });
  type File = (typeof files)[number];
  const byPath = new Map(files.map((file) => [file.path, file]));
  function binding(file: File, id: string): { file: File; node: Node } | undefined {
    const local = file.bindings.get(id);
    if (local) return { file, node: local };
    const imported = file.imports.get(id);
    if (!imported) return;
    const target = moduleTarget(file.path, imported.target);
    const dependency = [
      target,
      `${target}.ts`,
      `${target}.tsx`,
      `${target}/index.ts`,
      `${target}/index.tsx`,
    ]
      .map((path) => byPath.get(path))
      .find(Boolean);
    const node = dependency?.bindings.get(imported.imported);
    return dependency && node ? { file: dependency, node } : undefined;
  }
  function resolve(file: File, input: Node, seen = new Set<Node>()): { file: File; node: Node } {
    const node = unwrap(input);
    if (seen.has(node)) throw new Error(`${file.path}: cyclic API declaration`);
    const id =
      node.type === "Identifier"
        ? node.name
        : node.type === "TSTypeReference" && node.typeName.type === "Identifier"
          ? node.typeName.name
          : undefined;
    const found = id ? binding(file, id) : undefined;
    if (!found) return { file, node };
    seen.add(node);
    return resolve(found.file, found.node, seen);
  }
  function options(file: File, input: Node, seen = new Set<Node>()): string[] {
    const resolved = resolve(file, input);
    const { node } = resolved;
    if (seen.has(node)) throw new Error(`${file.path}: cyclic prop type`);
    const next = new Set([...seen, node]);
    if (node.type === "TSUnionType")
      return node.types.flatMap((type) => options(resolved.file, type, next));
    if (node.type === "TSLiteralType") return [name(node.literal) ?? "unknown"];
    if (node.type === "TSBooleanKeyword") return ["false", "true"];
    if (node.type === "TSNullKeyword") return ["null"];
    if (node.type === "TSUndefinedKeyword") return ["undefined"];
    if (node.type === "TSStringKeyword") return ["string"];
    if (node.type === "TSNumberKeyword") return ["number"];
    return [`type:${resolved.file.text.slice(node.start, node.end).replaceAll("\r\n", "\n")}`];
  }
  function properties(
    file: File,
    input: Node,
    seen = new Set<Node>(),
  ): { key: string; value: Node; file: File }[] {
    const resolved = resolve(file, input);
    if (resolved.node.type !== "ObjectExpression")
      throw new Error(`${file.path}: API configuration must be a static object`);
    if (seen.has(resolved.node)) throw new Error(`${file.path}: cyclic API configuration`);
    const next = new Set([...seen, resolved.node]);
    return resolved.node.properties.flatMap((property) => {
      if (property.type === "SpreadElement")
        return properties(resolved.file, property.argument, next);
      const keyNode = property.computed ? resolve(resolved.file, property.key).node : property.key;
      const key = property.computed && keyNode.type !== "Literal" ? undefined : name(keyNode);
      if (key === undefined)
        throw new Error(`${file.path}: API configuration has an unresolved key`);
      return [{ key, value: property.value, file: resolved.file }];
    });
  }
  function isFactory(file: File, input: Node, seen = new Set<Node>()): boolean {
    const node = unwrap(input);
    if (seen.has(node)) throw new Error(`${file.path}: cyclic CVA alias`);
    if (node.type === "Identifier") {
      if (file.factories.has(node.name)) return true;
      const found = binding(file, node.name);
      if (!found) return false;
      seen.add(node);
      return isFactory(found.file, found.node, seen);
    }
    if (
      node.type === "MemberExpression" &&
      node.object.type === "Identifier" &&
      file.namespaces.has(node.object.name)
    ) {
      const key = node.computed ? resolve(file, node.property).node : node.property;
      if (node.computed && key.type !== "Literal")
        throw new Error(`${file.path}: unresolved CVA namespace member`);
      return name(key) === "cva";
    }
    return false;
  }
  const entries = new Set<string>();
  for (const file of files) {
    const add = (...parts: string[]) => entries.add([file.path, ...parts].join(" | "));
    add("module");
    for (const declaration of file.parsed.module.staticExports) {
      for (const entry of declaration.entries) {
        add(
          "export",
          entry.exportName.kind === "Default"
            ? "default"
            : (entry.exportName.name ?? `* from ${entry.moduleRequest?.value ?? "unknown"}`),
        );
      }
    }
    walk(file.parsed.program, (node, parents) => {
      const owner = [...parents]
        .reverse()
        .find(
          (parent) =>
            parent.type === "TSTypeAliasDeclaration" ||
            parent.type === "TSInterfaceDeclaration" ||
            parent.type === "FunctionDeclaration" ||
            parent.type === "VariableDeclarator",
        );
      const ownerName = owner && "id" in owner ? (name(owner.id) ?? "anonymous") : "anonymous";
      if (node.type === "TSPropertySignature") {
        const keyNode = node.computed ? resolve(file, node.key).node : node.key;
        const key = node.computed && keyNode.type !== "Literal" ? undefined : name(keyNode);
        if (key === undefined) throw new Error(`${file.path}: unresolved prop key`);
        const prefix = ["prop", ownerName, key, node.optional ? "optional" : "required"];
        add(...prefix);
        if (node.typeAnnotation)
          for (const value of options(file, node.typeAnnotation.typeAnnotation))
            add(...prefix, value);
      }
      if (node.type !== "CallExpression" || !isFactory(file, node.callee)) return;
      add("cva", ownerName);
      if (!node.arguments[1]) return;
      const config = properties(file, node.arguments[1]);
      for (const variants of config.filter((property) => property.key === "variants")) {
        for (const axis of properties(variants.file, variants.value)) {
          add("cva", ownerName, axis.key);
          for (const option of properties(axis.file, axis.value))
            add("cva", ownerName, axis.key, option.key);
        }
      }
    });
  }
  return [...entries].sort();
}

export function readPrimitiveManifest(text: string): string[] {
  const value: unknown = JSON.parse(text);
  const invalid = () =>
    new Error("Primitive API manifest must contain sorted paths and unique, sorted API arrays");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const paths = Object.keys(value);
  if (JSON.stringify(paths) !== JSON.stringify([...paths].sort())) throw invalid();
  return Object.entries(value).flatMap(([path, entries]: [string, unknown]) => {
    if (
      !Array.isArray(entries) ||
      !entries.every((entry): entry is string => typeof entry === "string") ||
      JSON.stringify(entries) !== JSON.stringify([...new Set(entries)].sort())
    )
      throw invalid();
    return entries.map((entry) => `${path} | ${entry}`);
  });
}

export function comparePrimitiveApi(current: string[], approved: string[]): string[] {
  const actual = new Set(current);
  const allowed = new Set(approved);
  return [
    ...current.filter((entry) => !allowed.has(entry)).map((entry) => `Unapproved API: ${entry}`),
    ...approved
      .filter((entry) => !actual.has(entry))
      .map((entry) => `Remove stale approval: ${entry}`),
  ];
}
