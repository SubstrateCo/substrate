import { ruleTester } from "../test-support.ts";
import { noAdhocControl } from "./no-adhoc-control.ts";

ruleTester.run("no-adhoc-control", noAdhocControl, {
  valid: [
    '<Button variant="outline" size="sm">Save</Button>',
    '<Pressable className="flex w-full items-center gap-2 rounded-md py-2 text-sm hover:text-foreground">Details</Pressable>',
    '<Pressable className="group flex min-w-0 flex-col gap-2 rounded-lg p-1">Preview</Pressable>',
    '<Pressable className="flex w-full gap-3 rounded-lg border bg-card p-4">Card</Pressable>',
    '<Pressable focus="inset" className="flex h-full min-w-0 items-center gap-1 px-2 hover:bg-row-hover aria-expanded:bg-row-hover">Filter value</Pressable>',
    "<Pressable className={segmentClassName}>Filter value</Pressable>",
    '<Pressable disabled={disabled} aria-label={`Remove ${label}`} className="flex size-5 shrink-0 items-center justify-center text-muted-foreground hover:bg-row-highlight hover:text-foreground" onClick={onRemove}><X aria-hidden="true" className="size-3" /></Pressable>',
    '<Pressable className="h-8 bg-transparent px-3 hover:bg-muted">Unstyled action</Pressable>',
    '<Item asChild><button type="button" className="w-full min-w-0 items-start text-left">Row</button></Item>',
    '<Item asChild><a className="hover:bg-muted" href="/">Row</a></Item>',
    '<div><button className="h-8 bg-card">Handled by no-native-element</button></div>',
  ],
  invalid: [
    {
      code: '<Pressable className="inline-flex h-8 items-center rounded-md border bg-card px-3">Save</Pressable>',
      errors: [{ messageId: "pressable" }],
    },
    {
      code: '<Pressable className="flex size-5 items-center justify-center bg-muted hover:bg-row-hover"><X /></Pressable>',
      errors: [{ messageId: "pressable" }],
    },
    {
      code: '<Pressable className={cn("flex", active && "rounded-md bg-primary px-3 py-1")}>Save</Pressable>',
      errors: [{ messageId: "pressable" }],
    },
    {
      code: '<Item asChild><button className="w-full text-left hover:bg-row-hover">Row</button></Item>',
      errors: [{ messageId: "item" }],
    },
    {
      code: '<Item asChild size="xs"><button className={cn("w-full", selected ? "bg-muted" : "py-2")}>Row</button></Item>',
      errors: [{ messageId: "item" }],
    },
  ],
});
