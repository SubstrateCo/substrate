import { readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";

export interface UnusedComponentProp {
  file: string;
  line: number;
  column: number;
  component: string;
  prop: string;
}

interface Component {
  name: string;
  props: ts.PropertySignature[];
  supplied: Set<string>;
  callers: number;
  escaped: boolean;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.[cm]?tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

function visit(node: ts.Node, callback: (node: ts.Node) => void) {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

function rendersJsx(body: ts.ConciseBody): boolean {
  let found = false;
  const walk = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
      found = true;
      return;
    }
    if (node !== body && ts.isFunctionLike(node)) return;
    ts.forEachChild(node, walk);
  };
  walk(body);
  return found;
}

// This is a closed-world check of web/src, not a proof that a public API can be removed.
export function scanUnusedComponentProps(
  webRoot: string,
  readFile?: (file: string) => string | undefined,
): UnusedComponentProp[] {
  const src = resolve(webRoot, "src");
  const files = sourceFiles(src).sort();
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noLib: true,
    types: [],
    baseUrl: webRoot,
    paths: { "@/*": ["src/*"] },
  };
  const host = ts.createCompilerHost(options);
  if (readFile) host.readFile = readFile;
  // External libraries are outside this check. Their unresolved types are treated as unknown.
  host.resolveModuleNameLiterals = (names, containingFile) =>
    names.map(({ text }) => {
      const result = ts.resolveModuleName(text, containingFile, options, host).resolvedModule;
      const local = result && resolve(result.resolvedFileName).startsWith(src + sep);
      return { resolvedModule: local ? result : undefined };
    });
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const sources = files.map((file) => program.getSourceFile(file)!);
  const components = new Map<ts.Symbol, Component>();
  const symbolAt = (node: ts.Node) => {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  };

  for (const source of sources) {
    visit(source, (node) => {
      let name: ts.Identifier;
      let fn: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;
      if (ts.isFunctionDeclaration(node) && node.name) {
        name = node.name;
        fn = node;
      } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        if (!node.initializer) return;
        if (!ts.isArrowFunction(node.initializer) && !ts.isFunctionExpression(node.initializer))
          return;
        name = node.name;
        fn = node.initializer;
      } else return;
      if (!/^[A-Z]/.test(name.text) || !fn.body || !rendersJsx(fn.body)) return;
      const annotation = fn.parameters[0]?.type;
      if (!annotation) return;
      const containers: ts.Node[] = [];
      if (ts.isTypeLiteralNode(annotation)) containers.push(annotation);
      if (ts.isTypeReferenceNode(annotation)) {
        for (const declaration of symbolAt(annotation.typeName)?.declarations ?? []) {
          if (ts.isInterfaceDeclaration(declaration)) containers.push(declaration);
          if (ts.isTypeAliasDeclaration(declaration) && ts.isTypeLiteralNode(declaration.type)) {
            containers.push(declaration.type);
          }
        }
      }
      const props = checker
        .getTypeFromTypeNode(annotation)
        .getProperties()
        .flatMap((prop) =>
          (prop.declarations ?? []).filter(
            (declaration): declaration is ts.PropertySignature =>
              ts.isPropertySignature(declaration) &&
              !!declaration.questionToken &&
              containers.includes(declaration.parent) &&
              (ts.isIdentifier(declaration.name) || ts.isStringLiteral(declaration.name)),
          ),
        );
      const symbol = symbolAt(name);
      if (symbol && props.length) {
        components.set(symbol, {
          name: name.text,
          props,
          supplied: new Set(),
          callers: 0,
          escaped: false,
        });
      }
    });
  }

  for (const source of sources) {
    visit(source, (node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const symbol = symbolAt(node.tagName);
        const component = symbol && components.get(symbol);
        if (!component) return;
        component.callers++;
        for (const attribute of node.attributes.properties) {
          if (ts.isJsxAttribute(attribute)) {
            component.supplied.add(attribute.name.getText(source));
          } else {
            const type = checker.getTypeAtLocation(attribute.expression);
            if (
              !(type.flags & ts.TypeFlags.Object) ||
              type.isUnionOrIntersection() ||
              checker.getIndexTypeOfType(type, ts.IndexKind.String)
            ) {
              component.escaped = true;
            } else {
              for (const prop of type.getProperties()) component.supplied.add(prop.name);
            }
          }
        }
        if (ts.isJsxOpeningElement(node) && ts.isJsxElement(node.parent)) {
          const hasChildren = node.parent.children.some((child) =>
            ts.isJsxText(child)
              ? !!child.text.trim()
              : !ts.isJsxExpression(child) || !!child.expression,
          );
          if (hasChildren) component.supplied.add("children");
        }
      }
      if (!ts.isIdentifier(node)) return;
      const symbol = symbolAt(node);
      const component = symbol && components.get(symbol);
      if (!component) return;
      const parent = node.parent;
      const declarationName =
        (ts.isFunctionDeclaration(parent) || ts.isVariableDeclaration(parent)) &&
        parent.name === node;
      const importOrExport =
        ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isExportSpecifier(parent);
      if (declarationName || importOrExport) return;
      let tag: ts.Node = node;
      while (ts.isPropertyAccessExpression(tag.parent)) tag = tag.parent;
      if (
        (ts.isJsxOpeningElement(tag.parent) ||
          ts.isJsxSelfClosingElement(tag.parent) ||
          ts.isJsxClosingElement(tag.parent)) &&
        tag.parent.tagName === tag
      )
        return;
      component.escaped = true;
    });
  }

  const findings: UnusedComponentProp[] = [];
  for (const component of components.values()) {
    if (!component.callers || component.escaped) continue;
    for (const prop of component.props) {
      if (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name)) continue;
      const name = prop.name.text;
      if (component.supplied.has(name)) continue;
      const source = prop.getSourceFile();
      const position = source.getLineAndCharacterOfPosition(prop.name.getStart(source));
      findings.push({
        file: relative(webRoot, source.fileName).replaceAll("\\", "/"),
        line: position.line + 1,
        column: position.character + 1,
        component: component.name,
        prop: name,
      });
    }
  }
  return findings.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
  );
}
