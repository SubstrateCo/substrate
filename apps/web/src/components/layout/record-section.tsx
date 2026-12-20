import type { ComponentProps, ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { ChevronDown } from "lucide-react";

export const recordRows = "-mx-2.5 grid gap-px";

export type SectionDisclosure = { open: boolean; onOpenChange: (open: boolean) => void };

/**
 * A titled group in a record sheet or page. With `collapsible`, the title folds the description
 * and body away; the actions stay in reach.
 */
export function RecordSection({
  title,
  count,
  cue,
  description,
  actions,
  collapsible,
  children,
  ...section
}: {
  title: ReactNode;
  count?: ReactNode;
  cue?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  collapsible?: SectionDisclosure;
} & Omit<ComponentProps<"section">, "title" | "className" | "style">) {
  const counted = count !== undefined && <span className="font-normal tabular-nums">{count}</span>;
  const body = (
    <>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
      {children}
    </>
  );
  const header = (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <Heading level={3} variant="label">
          <span className="flex items-center gap-1.5 wrap-anywhere">
            {collapsible ? (
              <span className="-ml-2 inline-flex shrink-0">
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="disclosure" size="xs">
                    {title}
                    {counted}
                    <ChevronDown
                      aria-hidden="true"
                      className="transition-transform duration-150 ease-out group-data-[state=closed]/record-section:-rotate-90"
                    />
                  </Button>
                </CollapsibleTrigger>
              </span>
            ) : (
              <>
                {title}
                {counted}
              </>
            )}
            {cue}
          </span>
        </Heading>
      </div>
      {actions && (
        <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center gap-0.5">
          {actions}
        </div>
      )}
    </div>
  );
  if (!collapsible)
    return (
      <section {...section} className="grid min-w-0 content-start gap-2" style={undefined}>
        {header}
        {body}
      </section>
    );
  return (
    <Collapsible asChild open={collapsible.open} onOpenChange={collapsible.onOpenChange}>
      <section
        {...section}
        className="group/record-section grid min-w-0 content-start gap-2"
        style={undefined}
      >
        {header}
        <CollapsibleContent>
          <div className="grid min-w-0 gap-2">{body}</div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

export function RecordSectionAction({
  label,
  children,
  ...button
}: { label: string } & Omit<
  ComponentProps<typeof Button>,
  "variant" | "size" | "className" | "style"
>) {
  return (
    <IconAction type="button" label={label} {...button}>
      {children}
    </IconAction>
  );
}

export function PropertyList(props: Omit<ComponentProps<"dl">, "className" | "style">) {
  return <dl {...props} className="grid min-w-0" style={undefined} />;
}

export function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-2">
      <dt className="w-28 max-w-full shrink-0 text-xs wrap-anywhere text-muted-foreground">
        {label}
      </dt>
      <dd className="flex min-w-0 flex-1 basis-32 items-center text-sm wrap-anywhere [&>*]:max-w-full [&>*]:min-w-0">
        {children}
      </dd>
    </div>
  );
}

export function NotSet() {
  return <span className="text-muted-foreground">Not set</span>;
}
