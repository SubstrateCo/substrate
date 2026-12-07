// The web definition imports only `class-variance-authority`, so the test can run it as is.
import { buttonVariants as webButtonVariants } from "../../../../web/src/components/ui/button-variants";
import { buttonHeights, buttonTextVariants, buttonVariants } from "./button-variants";
import { cn } from "@/lib/utils";
import { describe, expect, test } from "bun:test";
import type { VariantProps } from "class-variance-authority";

type WebVariant = NonNullable<VariantProps<typeof webButtonVariants>["variant"]>;
type WebSize = NonNullable<VariantProps<typeof webButtonVariants>["size"]>;

// Each record must name every web variant and size, and nothing else: a name added, removed, or
// renamed on either side fails the type check.
const variants: Record<WebVariant, true> = {
  default: true,
  outline: true,
  ghost: true,
  avatar: true,
  destructive: true,
  "destructive-ghost": true,
  link: true,
  accent: true,
  rail: true,
  workspace: true,
  sidebar: true,
  property: true,
  field: true,
  disclosure: true,
  reaction: true,
};
const heights: Record<WebSize, number> = buttonHeights;

/**
 * The classes that decide how a resting button looks and how large it is: size, spacing, radius,
 * border, background, and text. State (`hover:`, `active:`, `dark:`), focus, motion, and the text
 * colour every control inherits are left out, since native shows them differently.
 */
const look = /^(h|min-h|size|w|px|py|pr|pl|gap|gap-x|rounded|border|bg|text|font|justify)(-|$)/;
const ignored = /^(bg-clip-|text-(left|center|right)$|text-foreground$)/;

function lookOf(classes: string) {
  return cn(classes)
    .split(/\s+/)
    .filter((name) => look.test(name) && !ignored.test(name))
    .sort();
}

function heightOf(classes: string) {
  const match = /(?:^|\s)(?:min-h|h|size)-(\d+(?:\.\d+)?)(?:\s|$)/.exec(cn(classes));
  return match ? Number(match[1]) * 4 : null;
}

// SAFETY: the keys of a Record<WebVariant, true> are exactly the web variant names.
const variantNames = Object.keys(variants) as WebVariant[];
// SAFETY: the keys of a Record<WebSize, number> are exactly the web size names.
const sizeNames = Object.keys(heights) as WebSize[];

describe("native Button matches the web Button", () => {
  for (const variant of variantNames)
    for (const size of sizeNames)
      test(`${variant} ${size}`, () => {
        const web = webButtonVariants({ variant, size });
        const native = `${buttonVariants({ variant, size })} ${buttonTextVariants({ variant, size })}`;
        expect(lookOf(native)).toEqual(lookOf(web));
      });

  for (const size of sizeNames)
    test(`${size} touch-slop height is the web height`, () => {
      expect(heightOf(webButtonVariants({ size }))).toBe(heights[size]);
    });
});
