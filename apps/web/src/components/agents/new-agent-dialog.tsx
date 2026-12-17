import { useNewAgentWizard } from "./create/new-agent-wizard";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";

/** Creates an agent in three steps: the harness, then one of its models, then the details. */
export function NewAgentDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const createFocus = useFocusReturn();
  const wizard = useNewAgentWizard((id) => {
    toast.success("Agent created.");
    onCreated(id);
  });
  const { pending } = wizard;
  const modal = modalDialogProps({ pending, onClose, onRestoreFocus: createFocus.restore });
  return (
    <Dialog {...modal.root}>
      <DialogContent
        size="lg"
        className="group/agent-creator max-md:has-[textarea:focus]:h-(--phone-dialog-height,100dvh) max-md:has-[textarea:focus]:max-h-(--phone-dialog-height,100dvh)"
        {...modal.content}
      >
        <DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>
              <span className="max-md:group-has-[textarea:focus]/agent-creator:hidden">
                New agent
              </span>
              <span className="hidden max-md:group-has-[textarea:focus]/agent-creator:inline">
                Agent prompt
              </span>
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mr-11 hidden max-md:group-has-[textarea:focus]/agent-creator:inline-flex"
              onPointerDown={keepFocusOnPointerDown}
              onClick={() => {
                if (document.activeElement instanceof HTMLTextAreaElement) {
                  document.activeElement.blur();
                }
              }}
            >
              Done
            </Button>
          </div>
        </DialogHeader>
        <form {...wizard.formProps}>
          <DialogBody className="max-md:has-[textarea:focus]:flex max-md:has-[textarea:focus]:flex-col">
            <div className="max-md:group-has-[textarea:focus]/agent-creator:sr-only">
              <DialogDescription>{wizard.description}</DialogDescription>
            </div>
            <div className="max-md:group-has-[textarea:focus]/agent-creator:hidden">
              {wizard.stepList}
            </div>
            {wizard.fields}
          </DialogBody>
          <DialogFooter>
            <section className="flex w-full items-center justify-between gap-2">
              {wizard.back && (
                <div className="max-sm:[@media(max-height:500px)]:grid max-sm:[@media(max-height:500px)]:grid-cols-2">
                  {wizard.back}
                </div>
              )}
              <div className="ml-auto flex gap-2 max-sm:[@media(max-height:500px)]:grid max-sm:[@media(max-height:500px)]:grid-cols-2">
                <Button
                  type="button"
                  variant="outline"
                  className="max-md:group-has-[textarea:focus]/agent-creator:hidden"
                  disabled={pending}
                  onPointerDown={keepFocusOnPointerDown}
                  onClick={onClose}
                >
                  Cancel
                </Button>
                {wizard.submit}
              </div>
            </section>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
