import type { ReactNode } from "react";

import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { ControlTarget } from "@/components/ui/control-target";
import { Heading } from "@/components/ui/heading";

export function AuthFrame({
  title,
  description,
  actions,
  footer,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <ControlTarget asChild mode="auth">
      <main className="fixed inset-0 overflow-y-auto bg-background">
        <div className="mx-auto w-full max-w-md px-4 pt-16 pb-12 sm:px-6 sm:pt-24">
          <div className="mb-5 flex min-h-8 flex-wrap items-center justify-between gap-2">
            <span className="flex shrink-0 items-center gap-2 text-sm font-medium">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="size-6 shrink-0 rounded-md bg-primary text-primary-foreground shadow-surface"
              >
                <rect x="6" y="6" width="5" height="5" rx="1.25" fill="currentColor" />
                <rect
                  x="13"
                  y="6"
                  width="5"
                  height="5"
                  rx="1.25"
                  fill="currentColor"
                  opacity="0.6"
                />
                <rect
                  x="6"
                  y="13"
                  width="5"
                  height="5"
                  rx="1.25"
                  fill="currentColor"
                  opacity="0.6"
                />
                <rect x="13" y="13" width="5" height="5" rx="2.5" fill="currentColor" />
              </svg>
              <span className="truncate">Substrate</span>
            </span>
            {actions && (
              <nav
                aria-label="Account"
                className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1 whitespace-nowrap *:text-muted-foreground *:hover:text-foreground"
              >
                {actions}
              </nav>
            )}
          </div>
          <Card>
            <CardHeader className="px-4 sm:px-6">
              <Heading level={1} variant="page">
                {title}
              </Heading>
              {description && <CardDescription>{description}</CardDescription>}
            </CardHeader>
            {children && (
              <CardContent className="px-4 sm:px-6">
                <div className="min-w-0 space-y-5">{children}</div>
              </CardContent>
            )}
          </Card>
          {footer && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-x-1 text-sm text-muted-foreground">
              {footer}
            </div>
          )}
        </div>
      </main>
    </ControlTarget>
  );
}
