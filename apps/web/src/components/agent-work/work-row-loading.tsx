import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Item, ItemContent } from "@/components/ui/item";

export function WorkRowLoading() {
  return (
    <Item asChild size="xs">
      <li>
        <ItemContent className="min-w-0">
          <p className="text-sm font-medium">
            <SkeletonText width="12rem" />
          </p>
          <p className="text-xs text-muted-foreground">
            <SkeletonText width="16rem" />
          </p>
        </ItemContent>
      </li>
    </Item>
  );
}
