import { recognizeUrl } from "@substrate/contracts/urls";

import { Children, type ComponentProps } from "react";

import { LinkIcon } from "./link-icon";
import { useLinkTitle } from "./use-link-title";
import { TextLink } from "@/components/ui/text-link";

/** Custom labels stay intact; the destination is always available on hover and focus. */
export function DomainLink({ href, children, ...props }: ComponentProps<typeof TextLink>) {
  const link = href ? recognizeUrl(href) : null;
  const parts = Children.toArray(children);
  // oxlint-disable-next-line deslop/no-runtime-typeof -- ReactNode is a presentation union; only plain text labels can be replaced safely.
  const text = parts.filter((child): child is string => typeof child === "string");
  const rawLabel = children == null || (parts.length === text.length && text.join("") === href);
  const title = useLinkTitle(href ?? "", !!link && rawLabel);
  return (
    <TextLink {...props} href={href} title={href}>
      {link && link.provider !== "web" && (
        <span className="mr-1 inline-flex align-text-bottom">
          <LinkIcon link={link} />
        </span>
      )}
      {rawLabel ? (title ?? children ?? link?.title ?? href) : children}
    </TextLink>
  );
}
