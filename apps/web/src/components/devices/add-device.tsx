import { PairDevice } from "./device-pairing";
import { platformOrigin } from "@/api/device/runtime";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function AddDevice({
  userId,
  organizationId,
  onClose,
}: {
  userId: string;
  organizationId?: string | null;
  onClose: () => void;
}) {
  const modal = modalDialogProps({ onClose });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>Add device</DialogTitle>
          <DialogDescription>
            Connect another computer so your agents can work there and you can open their work from
            anywhere.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Tabs defaultValue="pair">
            <TabsList aria-label="Device setup method">
              <TabsTrigger value="pair">Pair with a code</TabsTrigger>
              <TabsTrigger value="server">Headless / Linux server</TabsTrigger>
            </TabsList>
            <TabsContent value="pair">
              <PairDevice userId={userId} activeOrganizationId={organizationId} />
            </TabsContent>
            <TabsContent value="server">
              <div className="grid gap-4">
                <p className="text-sm text-muted-foreground">
                  On the server you want to connect, run the installed Substrate Device command and
                  follow the pairing link. Then install the service to keep it running.
                </p>
                {["substrate-device pair", "substrate-device service install"].map((base) => {
                  const command = `${base} --api-url ${platformOrigin()}`;
                  return (
                    <div
                      key={command}
                      className="flex items-center justify-between gap-2 border-b py-3"
                    >
                      <code className="min-w-0 text-sm break-all">{command}</code>
                      <CopyButton
                        label={`Copy ${command}`}
                        size="icon-sm"
                        onCopy={() => navigator.clipboard.writeText(command)}
                      />
                    </div>
                  );
                })}
                <p className="text-sm text-muted-foreground">
                  The pairing link opens a secure approval page where you name the device and choose
                  its workspaces.
                </p>
              </div>
            </TabsContent>
          </Tabs>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
