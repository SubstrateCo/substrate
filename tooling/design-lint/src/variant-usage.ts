import { posix } from "node:path";
import {
  parseSync,
  Visitor,
  type CallExpression,
  type Expression,
  type ImportDeclaration,
  type JSXOpeningElement,
  type ObjectExpression,
  type TSTypeAliasDeclaration,
} from "oxc-parser";

export type Variant = { file: string; group: string; value: string; factory?: string };
export type SourceFile = { path: string; text: string };

function modulePath(from: string, target: string) {
  const path = target.startsWith("@/")
    ? `apps/web/src/${target.slice(2)}`
    : target.startsWith(".")
      ? posix.join(posix.dirname(from), target)
      : target;
  return path.replace(/(?:\/index)?\.[cm]?tsx?$/, "").replace(/\/index$/, "");
}

function key(node: Expression | { type: string; name?: string }) {
  if (node.type === "Identifier" && "name" in node) return node.name;
  if (node.type === "Literal" && "value" in node && typeof node.value === "string")
    return node.value;
  return undefined;
}

function properties(node: Expression | undefined) {
  return node?.type === "ObjectExpression"
    ? node.properties.filter(
        (
          property,
        ): property is Extract<ObjectExpression["properties"][number], { type: "Property" }> =>
          property.type === "Property" && !property.computed,
      )
    : [];
}

function indexFile(file: SourceFile) {
  const parsed = parseSync(file.path, file.text);
  const factories = new Map<string, ObjectExpression | undefined>();
  const imports: ImportDeclaration[] = [];
  const elements: JSXOpeningElement[] = [];
  const calls: CallExpression[] = [];
  const references = new Map<string, Set<number>>();
  const aliases: { name: string; source: string }[] = [];
  const shadowed = new Set<string>();
  const indirect: string[] = [];
  const cva = new Set<string>();
  const functions: { id?: { name: string } | null; params: { start: number; end: number }[] }[] =
    [];
  const types: TSTypeAliasDeclaration[] = [];
  for (const statement of parsed.program.body) {
    if (
      statement.type !== "ImportDeclaration" ||
      statement.source.value !== "class-variance-authority"
    )
      continue;
    for (const specifier of statement.specifiers)
      if (specifier.type === "ImportSpecifier" && key(specifier.imported) === "cva")
        cva.add(specifier.local.name);
  }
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
      if (inImport) return;
      const sites = references.get(node.name) ?? new Set<number>();
      sites.add(node.start);
      references.set(node.name, sites);
    },
    VariableDeclarator(node) {
      if (node.id.type !== "Identifier") return;
      shadowed.add(node.id.name);
      if (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression")
        functions.push({ id: node.id, params: node.init.params });
      if (node.init?.type === "Identifier")
        aliases.push({ name: node.id.name, source: node.init.name });
      if (
        node.init?.type === "CallExpression" &&
        node.init.callee.type === "Identifier" &&
        cva.has(node.init.callee.name)
      ) {
        const options = node.init.arguments[1];
        factories.set(node.id.name, options?.type === "ObjectExpression" ? options : undefined);
      }
    },
    CallExpression(node) {
      calls.push(node);
    },
    FunctionDeclaration(node) {
      functions.push(node);
      for (const param of node.params) if (param.type === "Identifier") shadowed.add(param.name);
    },
    ArrowFunctionExpression(node) {
      for (const param of node.params) if (param.type === "Identifier") shadowed.add(param.name);
    },
    FunctionExpression(node) {
      for (const param of node.params) if (param.type === "Identifier") shadowed.add(param.name);
    },
    TSTypeAliasDeclaration(node) {
      types.push(node);
    },
    JSXOpeningElement(node) {
      elements.push(node);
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
  const componentOwners = (factory: string) => {
    const names = new Set([factory]);
    const refersWithin = (name: string, start: number, end: number) =>
      [...(references.get(name) ?? [])].some((site) => site >= start && site < end);
    // A props type can wrap VariantProps in aliases such as Required<ToggleStyle>.
    for (let pass = 0; pass < types.length; pass++)
      for (const type of types)
        if (
          [...names].some((name) =>
            refersWithin(name, type.typeAnnotation.start, type.typeAnnotation.end),
          )
        )
          names.add(type.id.name);
    return functions
      .filter((fn) =>
        fn.params.some((param) =>
          [...names].some((name) => refersWithin(name, param.start, param.end)),
        ),
      )
      .flatMap((fn) => (fn.id ? [fn.id.name] : []));
  };
  return {
    ...file,
    factories,
    imports,
    elements,
    calls,
    references,
    aliases,
    indirect,
    componentOwners,
    shadowed,
    invalid: parsed.errors.length > 0,
  };
}

/** CVA keys, not arbitrary objects or text that happens to contain "variants". */
export function declaredVariants(files: SourceFile[]): Variant[] {
  return files.flatMap((file) => {
    const indexed = indexFile(file);
    if (indexed.invalid) throw new Error(`Cannot parse ${file.path}`);
    return [...indexed.factories].flatMap(([factory, options]) => {
      const config = properties(options);
      const groups = properties(config.find((property) => key(property.key) === "variants")?.value);
      const defaults = properties(
        config.find((property) => key(property.key) === "defaultVariants")?.value,
      );
      return groups.flatMap((group) => {
        const name = key(group.key);
        if (!name) return [];
        const values = properties(group.value)
          .map((property) => key(property.key))
          .filter((value) => value !== undefined);
        if (values.every((value) => value === "true" || value === "false")) return [];
        const fallback = defaults.find((property) => key(property.key) === name)?.value;
        return values
          .filter(
            (value) =>
              value !== "default" && !(fallback?.type === "Literal" && fallback.value === value),
          )
          .map((value) => ({ file: file.path, factory, group: name, value }));
      });
    });
  });
}

function strings(node: Expression): { values: string[]; unknown: boolean } {
  if (node.type === "Literal")
    return { values: typeof node.value === "string" ? [node.value] : [], unknown: false };
  if (node.type === "TemplateLiteral" && node.expressions.length === 0)
    return { values: [node.quasis[0]?.value.cooked ?? ""], unknown: false };
  if (
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression"
  )
    return strings(node.expression);
  if (node.type === "ConditionalExpression" || node.type === "LogicalExpression") {
    const left = strings(node.type === "ConditionalExpression" ? node.consequent : node.left);
    const right = strings(node.type === "ConditionalExpression" ? node.alternate : node.right);
    return { values: [...left.values, ...right.values], unknown: left.unknown || right.unknown };
  }
  return { values: [], unknown: true };
}

function referenceName(node: Expression | JSXOpeningElement["name"]): string | undefined {
  if (node.type === "Identifier" || node.type === "JSXIdentifier") return node.name;
  if (node.type === "JSXMemberExpression") {
    const object = referenceName(node.object);
    return object ? `${object}.${node.property.name}` : undefined;
  }
  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
    const object = referenceName(node.object);
    return object ? `${object}.${node.property.name}` : undefined;
  }
  return undefined;
}

/** Known references count independent consumer modules. Unknown references never prove a value unused. */
export function variantUsage(variants: Variant[], files: SourceFile[]) {
  const indexed = files.map(indexFile);
  for (const file of indexed) if (file.invalid) throw new Error(`Cannot parse ${file.path}`);
  const definitions = new Map(indexed.map((file) => [file.path, file]));
  const candidates = variants.map((variant) => {
    const factories = definitions.get(variant.file)?.factories;
    const factory =
      variant.factory ?? (factories?.size === 1 ? [...factories.keys()][0] : undefined);
    const base = factory?.endsWith("Variants") ? factory.slice(0, -"Variants".length) : undefined;
    const owner = variant.file.replace(/-variants\.ts$/, ".tsx");
    const owners = factory ? (definitions.get(owner)?.componentOwners(factory) ?? []) : [];
    return {
      variant,
      factory,
      components: owners.length ? owners : base ? [base[0]!.toUpperCase() + base.slice(1)] : [],
      owner,
      consumers: new Set<string>(),
      unknown: new Set<string>(),
    };
  });
  type Candidate = (typeof candidates)[number];
  for (const candidate of candidates)
    if (!candidate.factory || !candidate.components.length)
      candidate.unknown.add("unresolved definition");
  for (const file of indexed) {
    const components = new Map<string, Candidate[]>();
    const factories = new Map<string, Candidate[]>();
    // Without typed ownership, internal styles may arrive through context rather than JSX props.
    for (const candidate of candidates)
      if (
        candidate.variant.file === file.path &&
        candidate.factory &&
        !file.componentOwners(candidate.factory).length
      )
        factories.set(candidate.factory, [...(factories.get(candidate.factory) ?? []), candidate]);
    const external = (target: string) =>
      candidates.filter(
        (candidate) =>
          candidate.variant.file !== file.path &&
          candidate.owner !== file.path &&
          [candidate.variant.file, candidate.owner].some(
            (path) => modulePath(path, path) === modulePath(file.path, target),
          ),
      );
    for (const target of file.indirect)
      for (const candidate of external(target)) candidate.unknown.add(file.path);
    for (const declaration of file.imports) {
      if (declaration.importKind === "type") continue;
      const imported = external(declaration.source.value);
      for (const specifier of declaration.specifiers) {
        if (specifier.type === "ImportSpecifier" && specifier.importKind === "type") continue;
        const name = specifier.type === "ImportSpecifier" ? key(specifier.imported) : undefined;
        for (const candidate of imported) {
          const namespace = specifier.type === "ImportNamespaceSpecifier";
          if (
            !namespace &&
            !candidate.components.includes(name ?? "") &&
            name !== candidate.factory
          ) {
            if (specifier.type === "ImportDefaultSpecifier") candidate.unknown.add(file.path);
            continue;
          }
          const local = specifier.local.name;
          if (file.shadowed.has(local)) {
            candidate.unknown.add(file.path);
            continue;
          }
          for (const component of candidate.components)
            if (namespace || name === component)
              components.set(namespace ? `${local}.${component}` : local, [
                ...(components.get(namespace ? `${local}.${component}` : local) ?? []),
                candidate,
              ]);
          if (namespace || name === candidate.factory)
            factories.set(namespace ? `${local}.${candidate.factory}` : local, [
              ...(factories.get(namespace ? `${local}.${candidate.factory}` : local) ?? []),
              candidate,
            ]);
          // Calls below remove resolved factory references. Other JS uses remain uncertain.
          const unresolved = [...(file.references.get(local) ?? [])].filter(
            (start) =>
              !file.calls.some(
                (call) =>
                  call.callee.start === start && factories.has(referenceName(call.callee) ?? ""),
              ),
          );
          if (unresolved.length) candidate.unknown.add(file.path);
        }
      }
    }
    for (const alias of file.aliases) {
      const targets = components.get(alias.source);
      if (targets) components.set(alias.name, targets);
    }
    const record = (candidate: Candidate, expression: Expression) => {
      const result = strings(expression);
      if (
        file.path !== candidate.variant.file &&
        file.path !== candidate.owner &&
        result.values.includes(candidate.variant.value)
      )
        candidate.consumers.add(file.path);
      if (result.unknown) candidate.unknown.add(file.path);
    };
    for (const element of file.elements) {
      const name = referenceName(element.name) ?? "";
      if (!components.has(name))
        for (const [local, targets] of components)
          if (name.startsWith(`${local}.`))
            for (const candidate of targets) candidate.unknown.add(file.path);
      for (const candidate of components.get(name) ?? []) {
        for (const prop of element.attributes) {
          if (prop.type === "JSXSpreadAttribute") candidate.unknown.add(file.path);
          else if (
            prop.name.type === "JSXIdentifier" &&
            prop.name.name === candidate.variant.group
          ) {
            if (prop.value?.type === "JSXExpressionContainer") {
              if (prop.value.expression.type !== "JSXEmptyExpression")
                record(candidate, prop.value.expression);
            } else if (prop.value?.type === "Literal") record(candidate, prop.value);
          }
        }
      }
    }
    for (const call of file.calls) {
      for (const candidate of factories.get(referenceName(call.callee) ?? "") ?? []) {
        const options = call.arguments[0];
        if (!options) continue;
        if (options.type !== "ObjectExpression") {
          candidate.unknown.add(file.path);
          continue;
        }
        for (const prop of options.properties) {
          if (prop.type === "SpreadElement" || prop.computed) candidate.unknown.add(file.path);
          else if (key(prop.key) === candidate.variant.group) record(candidate, prop.value);
        }
      }
    }
  }
  return candidates.map(({ variant, consumers, unknown }) => ({
    variant,
    consumers: [...consumers],
    unknown: [...unknown],
  }));
}

export function singleUseVariants(variants: Variant[], files: SourceFile[]) {
  return variantUsage(variants, files)
    .filter(({ consumers }) => consumers.length === 1)
    .map(({ variant, consumers, unknown }) => ({ variant, consumer: consumers[0]!, unknown }));
}
