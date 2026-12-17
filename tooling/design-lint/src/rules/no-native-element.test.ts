import { ruleTester } from "../test-support.ts";
import { noNativeElement } from "./no-native-element.ts";

ruleTester.run("no-native-element", noNativeElement, {
  valid: [
    'import { Button } from "@/components/ui/button"; <Button type="button">Save</Button>;',
    '<Heading level={2} variant="record">Launch plan</Heading>',
    '<input type="hidden" name="slug" value={slug} />',
    '<input type={"file"} hidden onChange={onFiles} />',
    "<section><p>Body</p></section>",
    '<a href="https://example.com">Docs</a>',
    "<a href={csv} download>Download CSV</a>",
    'import { Button } from "@/components/ui/button"; <Button asChild size="sm"><a href={url} target="_blank" rel="noreferrer">Join</a></Button>',
    "<main><form><ul><li><span>Body</span></li></ul><svg /><video /><audio /></form></main>",
  ],
  invalid: [
    {
      code: '<Item asChild><button type="button">Helper</button></Item>',
      errors: [{ messageId: "native" }],
    },
    {
      code: '<Button asChild><input type="text" /></Button>',
      errors: [{ messageId: "native" }],
    },
    {
      code: '<Button asChild><a href={url} target="_blank">Join</a></Button>',
      errors: [{ messageId: "native" }],
    },
    { code: "<option>One</option>", errors: [{ messageId: "native" }] },
    { code: '<optgroup label="One" />', errors: [{ messageId: "native" }] },
    ...["textarea", "dialog", "hr", "kbd", "thead", "tfoot", "th"].map((tag) => ({
      code: `<${tag} />`,
      errors: [{ messageId: "native" }],
    })),
    {
      code: 'import { Button } from "@/components/ui/button"; <Button asChild={false}><a target="_blank" href={url}>Docs</a></Button>',
      errors: [{ messageId: "native" }],
    },
    { code: '<button type="button">Save</button>', errors: [{ messageId: "native" }] },
    { code: '<input type="text" name="title" />', errors: [{ messageId: "native" }] },
    { code: "<input type={kind} />", errors: [{ messageId: "native" }] },
    { code: "<input {...props} />", errors: [{ messageId: "native" }] },
    { code: '<label htmlFor="name">Name</label>', errors: [{ messageId: "native" }] },
    {
      code: '<h2 className="text-sm font-semibold">Members</h2>',
      errors: [{ messageId: "native" }],
    },
    { code: '<img src={src} alt="" />', errors: [{ messageId: "native" }] },
    {
      code: '<TooltipTrigger asChild><button type="button">Info</button></TooltipTrigger>',
      errors: [{ messageId: "native" }],
    },
    {
      code: "<select><option>One</option></select>",
      errors: [{ messageId: "native" }, { messageId: "native" }],
    },
    { code: "<pre>{output}</pre>", errors: [{ messageId: "native" }] },
    {
      code: '<a href={site} target="_blank" rel="noreferrer">{site}</a>',
      errors: [{ messageId: "native" }],
    },
    { code: '<progress aria-label="Uploading picture" />', errors: [{ messageId: "native" }] },
    {
      code: "<details><summary>Rules</summary>{rules}</details>",
      errors: [{ messageId: "native" }, { messageId: "native" }],
    },
    {
      code: "<table><tbody><tr><td>One</td></tr></tbody></table>",
      errors: [
        { messageId: "native" },
        { messageId: "native" },
        { messageId: "native" },
        { messageId: "native" },
      ],
    },
  ],
});

ruleTester.run("no-native-element (admin)", noNativeElement, {
  valid: [
    {
      code: 'import { Input } from "@/components/ui/input"; <Input />',
      options: [{ app: "admin" }],
    },
  ],
  invalid: [
    {
      code: "<button>Save</button>",
      options: [{ app: "admin" }],
      errors: [
        {
          message:
            '<button> is a raw element, so it skips the primitive\'s styles, states, and accessibility. Use <Button> from "@/components/ui/button". Native controls belong in src/components/ui/**. If the replacement is unavailable in this app, compose existing primitives or get approval to add it. Do not import primitives from another app.',
        },
      ],
    },
    ...[
      "img",
      "select",
      "option",
      "optgroup",
      "hr",
      "progress",
      "details",
      "summary",
      "kbd",
      "pre",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
    ].map((tag) => ({
      code: `<${tag} />`,
      options: [{ app: "admin" }],
      errors: [{ messageId: "native" }],
    })),
    {
      code: '<input type="checkbox" />',
      options: [{ app: "admin" }],
      errors: [{ messageId: "native" }],
    },
    {
      code: '<input type="radio" />',
      options: [{ app: "admin" }],
      errors: [{ messageId: "native" }],
    },
    {
      code: '<a href={url} target="_blank">Docs</a>',
      options: [{ app: "admin" }],
      errors: [{ messageId: "native" }],
    },
  ],
});
