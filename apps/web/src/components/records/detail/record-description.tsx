import { CopyButton } from "@/components/feedback/actions/copy-button";
import { actionRow, RowActions } from "@/components/layout/actions/row-actions";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import { Pressable } from "@/components/ui/pressable";
import { cn } from "cn";

export function RecordDescription({
  description,
  onAdd,
  copyable = true,
}: {
  description?: string | null;
  onAdd?: () => void;
  /** Off where the record's header already copies the description with its title. */
  copyable?: boolean;
}) {
  if (description && !copyable)
    return (
      <div className="min-w-0 wrap-anywhere">
        <MessageMarkdown body={description} />
      </div>
    );
  if (description)
    return (
      <div className={cn(actionRow, "relative min-w-0 wrap-anywhere any-pointer-coarse:pr-8")}>
        <MessageMarkdown body={description} />
        <div className="absolute top-0 right-0">
          <RowActions floating label="Description actions">
            <CopyButton
              size="icon-sm"
              grouped
              label="Copy description"
              onCopy={() => navigator.clipboard.writeText(description)}
              successMessage="Description copied"
              errorMessage="Couldn’t copy description"
            />
          </RowActions>
        </div>
      </div>
    );
  if (!onAdd) return null;
  return (
    <span className="-mx-1 grid w-fit text-muted-foreground hover:text-foreground">
      <Pressable onClick={onAdd}>
        <span className="block rounded-sm px-1 text-left text-sm">Add a description</span>
      </Pressable>
    </span>
  );
}
