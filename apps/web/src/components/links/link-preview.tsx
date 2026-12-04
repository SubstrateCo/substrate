import type { RecognizedUrl } from "@substrate/contracts/urls";

import { LinkIcon } from "./link-icon";
import { useLinkTitle } from "./use-link-title";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { TextLink } from "@/components/ui/text-link";

export function LinkPreview({ link }: { link: RecognizedUrl }) {
  const title = useLinkTitle(link.href);
  return (
    <Item size="xs">
      <ItemMedia variant="icon">
        <LinkIcon link={link} />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>
          <TextLink href={link.href} title={link.href} className="truncate">
            {title ?? link.title}
          </TextLink>
        </ItemTitle>
        <ItemDescription>
          {link.site === link.hostname ? link.hostname : `${link.site} · ${link.hostname}`}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <CopyButton
          size="icon-sm"
          label="Copy link"
          onCopy={() => navigator.clipboard.writeText(link.href)}
        />
      </ItemActions>
    </Item>
  );
}
