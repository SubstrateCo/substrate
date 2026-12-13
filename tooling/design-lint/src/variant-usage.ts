import { posix } from "node:path";
import { parseSync, Visitor, type ImportDeclaration, type JSXOpeningElement } from "oxc-parser";

export type Variant = { file: string; group: string; value: string };
export type SourceFile = { path: string; text: string };

function modulePath(from: string, target: string) {
  const path = target.startsWith("@/")
    ? `apps/web/src/${target.slice(2)}`
    : target.startsWith(".")
      ? posix.join(posix.dirname(from), target)
      : target;
  return path.replace(/\.tsx?$/, "");
}

function indexFile(file: SourceFile) {
  const parsed = parseSync(file.path, file.text);
  const factories: string[] = [];
  const imports: ImportDeclaration[] = [];
  const elements: JSXOpeningElement[] = [];
  const references = new Set<string>();
  const indirect: string[] = [];
  let inImport = false;
  new Visitor({
    ImportDeclaration(node) {
      inImport = true;
      imports.push(node);
    },
    "ImportDeclaration:exit"() {
      inImport = false;
    },
    Identifier(node) {
      if (!inImport) references.add(node.name);
    },
    VariableDeclarator(node) {
      if (
        node.id.type === "Identifier" &&
        node.id.name.endsWith("Variants") &&
        node.init?.type === "CallExpression" &&
        node.init.callee.type === "Identifier" &&
        node.init.callee.name === "cva"
      )
        factories.push(node.id.name);
    },
    JSXOpeningElement(node) {
      elements.push(node);
    },
    JSXMemberExpression(node) {
      if (node.object.type === "JSXIdentifier") references.add(node.object.name);
    },
    ExportNamedDeclaration(node) {
      if (node.source) indirect.push(node.source.value);
    },
    ExportAllDeclaration(node) {
      indirect.push(node.source.value);
    },
    ImportExpression(node) {
      if (node.source.type === "Literal" && typeof node.source.value === "string")
        indirect.push(node.source.value);
    },
  }).visit(parsed.program);
  return {
    ...file,
    factories,
    imports,
    elements,
    references,
    indirect,
    invalid: parsed.errors.length > 0,
  };
}

/** Index each module once. Unknown or indirect uses veto a single-direct-use warning. */
export function singleUseVariants(variants: Variant[], files: SourceFile[]) {
  const indexed = files.map(indexFile);
  if (indexed.some((file) => file.invalid)) return [];
  const definitions = new Map(indexed.map((file) => [file.path, file]));
  type Candidate = {
    variant: Variant;
    component: string;
    factory: string;
    owner: string;
    uses: string[];
    unknown: boolean;
  };
  const modules = new Map<string, Candidate[]>();
  const candidates: Candidate[] = [];
  for (const variant of variants) {
    const factories = definitions.get(variant.file)?.factories;
    // Naming identifies the owner only when there is one factory.
    if (factories?.length !== 1) continue;
    const factory = factories[0]!;
    const base = factory.slice(0, -"Variants".length);
    if (!base) continue;
    const owner = variant.file.replace(/-variants\.ts$/, ".tsx");
    const candidate: Candidate = {
      variant,
      factory,
      owner,
      component: base[0]!.toUpperCase() + base.slice(1),
      uses: [],
      unknown: false,
    };
    candidates.push(candidate);
    for (const path of new Set([variant.file, owner])) {
      const key = modulePath(path, path);
      const group = modules.get(key) ?? [];
      group.push(candidate);
      modules.set(key, group);
    }
  }
  for (const file of indexed) {
    const locals = new Map<string, Candidate[]>();
    const external = (target: string) =>
      (modules.get(modulePath(file.path, target)) ?? []).filter(
        (candidate) => candidate.variant.file !== file.path && candidate.owner !== file.path,
      );
    for (const source of file.indirect)
      for (const candidate of external(source)) candidate.unknown = true;
    for (const declaration of file.imports) {
      if (declaration.importKind === "type") continue;
      const imported = external(declaration.source.value);
      for (const specifier of declaration.specifiers) {
        if (specifier.type !== "ImportSpecifier") {
          for (const candidate of imported) candidate.unknown = true;
          continue;
        }
        if (specifier.importKind === "type") continue;
        const name =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : specifier.imported.value;
        for (const candidate of imported) {
          if (name === candidate.factory) candidate.unknown = true;
          if (name !== candidate.component) continue;
          if (file.references.has(specifier.local.name)) candidate.unknown = true;
          const group = locals.get(specifier.local.name) ?? [];
          group.push(candidate);
          locals.set(specifier.local.name, group);
        }
      }
    }
    for (const element of file.elements) {
      if (element.name.type !== "JSXIdentifier") continue;
      for (const candidate of locals.get(element.name.name) ?? []) {
        for (const prop of element.attributes) {
          if (prop.type === "JSXSpreadAttribute") {
            candidate.unknown = true;
            continue;
          }
          if (prop.name.type !== "JSXIdentifier" || prop.name.name !== candidate.variant.group)
            continue;
          const value =
            prop.value?.type === "JSXExpressionContainer" ? prop.value.expression : prop.value;
          if (value?.type !== "Literal" || typeof value.value !== "string")
            candidate.unknown = true;
          else if (value.value === candidate.variant.value) candidate.uses.push(file.path);
        }
      }
    }
  }
  return candidates
    .filter(({ unknown, uses }) => !unknown && uses.length === 1)
    .map(({ variant, uses }) => ({ variant, consumer: uses[0]! }));
}
