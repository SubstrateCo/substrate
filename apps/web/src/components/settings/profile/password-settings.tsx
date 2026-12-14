import { useState } from "react";

import { PasswordChangeDialog } from "./password-change-dialog";
import { SettingsDetail } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";

export function PasswordSettings() {
  const [open, setOpen] = useState(false);
  return (
    <SettingsDetail
      title="Password"
      description="Change your password and sign out your other devices."
    >
      <Button variant="outline" onClick={() => setOpen(true)}>
        Change password
      </Button>
      {open && <PasswordChangeDialog onClose={() => setOpen(false)} />}
    </SettingsDetail>
  );
}
