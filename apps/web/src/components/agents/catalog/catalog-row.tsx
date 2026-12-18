import type { ReactNode } from "react";

import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";

export function CatalogRow({
  picture,
  name,
  detail,
  actions,
  mono,
}: {
  picture?: ReactNode;
  name: ReactNode;
  detail: ReactNode;
  actions?: ReactNode;
  mono?: boolean;
}) {
  return (
    <li className="group/row">
      <Item wrap="small">
        {picture && <ItemMedia variant="icon">{picture}</ItemMedia>}
        <div className="min-w-0 flex-1 wrap-anywhere max-sm:basis-48">
          <ItemContent>
            <div className="flex min-w-0">
              <ItemTitle>{mono ? <code>{name}</code> : name}</ItemTitle>
            </div>
            <ItemDescription>{detail}</ItemDescription>
          </ItemContent>
        </div>
        {actions && (
          <div className="max-sm:ml-auto max-sm:max-w-full">
            <ItemActions>
              <div className="flex items-center gap-2 max-sm:flex-wrap">{actions}</div>
            </ItemActions>
          </div>
        )}
      </Item>
    </li>
  );
}
