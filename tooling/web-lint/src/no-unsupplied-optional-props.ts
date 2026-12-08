import { scanUnusedComponentProps, type UnusedComponentProp } from "./unused-component-props.ts";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { RuleTester } from "oxlint/plugins-dev";

type Rule = Parameters<RuleTester["run"]>[1];

export function noUnsuppliedOptionalProps(webRoot: string): Rule {
  return {
    meta: {
      type: "suggestion",
      docs: { description: "Find optional web component props that no known caller supplies." },
      schema: [],
      messages: {
        unsupplied:
          "{{component}}.{{prop}} is never supplied by a known caller in apps/web/src. Review the prop and its default before removing it.",
      },
    },
    createOnce(context) {
      let findings: UnusedComponentProp[] | undefined;
      const sources = new Map<string, string>();
      const seen = new Set<string>();
      return {
        Program() {
          const file = resolve(context.filename);
          const local = relative(webRoot, file).replaceAll("\\", "/");
          if (!local.startsWith("src/")) return;
          const text = context.sourceCode.text;
          // Share one project snapshot across files in a lint pass. Re-lints and edited
          // buffers start a fresh snapshot, including the current unsaved source.
          if (!findings || seen.has(file) || sources.get(file) !== text) {
            sources.clear();
            seen.clear();
            findings = scanUnusedComponentProps(webRoot, (path) => {
              const key = resolve(path);
              const source = key === file ? text : readFileSync(path, "utf8");
              sources.set(key, source);
              return source;
            });
          }
          seen.add(file);
          for (const finding of findings) {
            if (finding.file !== local) continue;
            context.report({
              loc: { line: finding.line, column: finding.column - 1 },
              messageId: "unsupplied",
              data: { component: finding.component, prop: finding.prop },
            });
          }
        },
      };
    },
  };
}
