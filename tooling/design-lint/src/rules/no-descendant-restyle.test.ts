import { ruleTester } from "../test-support.ts";
import { noDescendantRestyle } from "./no-descendant-restyle.ts";

ruleTester.run("no-descendant-restyle", noDescendantRestyle, {
  valid: [
    '<div className="[&:has([data-slot=button])]:bg-muted [&:not([data-slot=button])]:h-8 [&[data-slot=button]]:h-8" />',
    '<div className="[&_div:has([data-slot=button])]:bg-muted [&+button]:h-8 [&~button]:h-8" />',
    '<div className="[&_[data-size^=icon]_svg]:size-3" />',
    '<div className="[&_button]:w-full [&_button]:justify-start [&>button]:max-w-full [&>button]:min-w-0 [&>button]:shrink-0 [&_button]:text-left" />',
    '<div className="[&_svg]:size-4 [&_button_svg]:size-3 [&_[data-slot=button]_svg]:text-muted-foreground" />',
    '<div className="h-8 rounded-md border px-2" />',
    '<div className="[[data-slot=button]~&]:mt-1 [&_[data-slot=item-content]]:gap-2" />',
    '<div className={getClasses("[&_button]:h-8")} />',
  ],
  invalid: [
    {
      code: '<div className="max-md:pointer-coarse:[&_[data-size^=icon]]:min-w-11" />',
      errors: [{ messageId: "restyle" }],
    },
    {
      code: '<div className={`[&>[data-size^="icon"]]:size-11`} />',
      errors: [{ messageId: "restyle" }],
    },
    { code: '<div className="[&_button]:h-8" />', errors: [{ messageId: "restyle" }] },
    { code: '<div className="[&_button]:min-w-11" />', errors: [{ messageId: "restyle" }] },
    {
      code: '<div className="max-md:pointer-coarse:[&>button]:min-h-11" />',
      errors: [{ messageId: "restyle" }],
    },
    {
      code: '<div className="[&_[data-slot=select-trigger]]:bg-card" />',
      errors: [{ messageId: "restyle" }],
    },
    {
      code: '<div className="[&_[data-slot=button][data-size=lg]]:px-1 [&_button]:rounded-none" />',
      errors: [{ messageId: "restyle" }],
    },
    {
      code: '<div className={cn("flex", compact && "sm:[&_button:hover]:!size-7")} />',
      errors: [{ messageId: "restyle" }],
    },
    {
      code: '<div className={`[&_[data-slot="input"]]:h-11!`} />',
      errors: [{ messageId: "restyle" }],
    },
  ],
});
