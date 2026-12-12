import { useNewAgentWizard } from "./create/new-agent-wizard";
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
      <DialogContent size="lg" {...modal.content}>
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>{wizard.description}</DialogDescription>
          <div className="mt-3">{wizard.stepList}</div>
        </DialogHeader>
        <form {...wizard.formProps}>
          <DialogBody>{wizard.fields}</DialogBody>
          <DialogFooter className="max-sm:grid max-sm:grid-cols-2 sm:justify-between">
            {wizard.back && <div>{wizard.back}</div>}
            <div className="flex gap-2 max-sm:contents sm:ml-auto">
              <Button
                type="button"
                variant="outline"
                className={wizard.back ? undefined : "max-sm:col-span-2"}
                disabled={pending}
                onClick={onClose}
              >
                Cancel
              </Button>
              <div className="max-sm:col-span-2 sm:contents max-sm:[&>button]:w-full">
                {wizard.submit}
              </div>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
