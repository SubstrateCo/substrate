import type { InterfaceDefinition } from "@substrate/contracts/interfaces/definition";
import {
  formatInterfaceIssues,
  interfaceIssues,
  interfaceScriptSources,
} from "@substrate/contracts/interfaces/validate";
import { ValidationError } from "@substrate/database";

import { Runtime } from "psychoscript";

const compiler = Runtime.make();

/**
 * Refuses a definition whose spec or scripts would fail, with every problem at once. Scripts are
 * only compiled to find syntax errors; the server never runs them.
 */
export function requireRunnableInterface(definition: InterfaceDefinition | undefined) {
  if (!definition) return;
  const issues = interfaceIssues(definition);
  for (const { path, source } of interfaceScriptSources(definition)) {
    const compiled = compiler.compile(source);
    if (!compiled.ok) issues.push({ path, message: compiled.error.message });
  }
  if (issues.length) throw new ValidationError(formatInterfaceIssues(issues));
}
