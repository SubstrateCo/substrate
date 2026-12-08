import { noUnsuppliedOptionalProps } from "./no-unsupplied-optional-props.ts";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";

RuleTester.describe = describe;
RuleTester.it = it;

const root = mkdtempSync(join(tmpdir(), "web-props-rule-"));
mkdirSync(join(root, "src"));
const code = `export function MessageList({ beginning }: { beginning?: string }) {
  return <div>{beginning}</div>;
}`;
writeFileSync(join(root, "src/list.tsx"), code);
writeFileSync(
  join(root, "src/app.tsx"),
  `import { MessageList } from "./list"; const app = <MessageList />;`,
);
after(() => rmSync(root, { recursive: true, force: true }));

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });
tester.run("web/no-unsupplied-optional-props", noUnsuppliedOptionalProps(root), {
  valid: [
    {
      filename: join(root, "other/list.tsx"),
      code,
    },
    {
      // The lint buffer, not the older file on disk, defines the component.
      filename: join(root, "src/list.tsx"),
      code: `export function MessageList() { return <div />; }`,
    },
  ],
  invalid: [
    {
      filename: join(root, "src/list.tsx"),
      code,
      errors: [
        {
          messageId: "unsupplied",
          data: { component: "MessageList", prop: "beginning" },
        },
      ],
    },
    {
      // A later lint of the same file must not retain the preceding declaration.
      filename: join(root, "src/list.tsx"),
      code: `export function MessageList({ end }: { end?: string }) {
        return <div>{end}</div>;
      }`,
      errors: [
        {
          messageId: "unsupplied",
          data: { component: "MessageList", prop: "end" },
        },
      ],
    },
  ],
});
