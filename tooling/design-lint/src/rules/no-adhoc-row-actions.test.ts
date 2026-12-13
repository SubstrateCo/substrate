import { ruleTester } from "../test-support.ts";
import { noAdhocRowActions } from "./no-adhoc-row-actions.ts";

ruleTester.run("no-adhoc-row-actions", noAdhocRowActions, {
  valid: [
    '<RowActions label="Actions"><RowAction label="Delete" /></RowActions>',
    '<div className="opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100" />',
    '<span className="opacity-60 group-hover/item:opacity-100" />',
    '<ChevronDown className="opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100" />',
    '<div className="opacity-0 group-hover/row:opacity-100" />',
  ],
  invalid: [
    {
      code: '<div className="flex opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 any-pointer-coarse:opacity-100"><Button /></div>',
      errors: [{ messageId: "recipe" }],
    },
    {
      code: '<span className="opacity-0 group-focus-within/section:opacity-100 group-hover/section:opacity-100"><Button /></span>',
      errors: [{ messageId: "recipe" }],
    },
    {
      code: '<ItemActions className={cn("flex", hidden && "opacity-0 group-hover/row:opacity-100 group-focus-visible/row:opacity-100")} />',
      errors: [{ messageId: "recipe" }],
    },
  ],
});
