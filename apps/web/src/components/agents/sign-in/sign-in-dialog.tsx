import type { HarnessRunStatus, HarnessSignInState } from "@substrate/contracts/harness-runtime";

import { useRef, useState } from "react";

import { CommandDialog, OutputLog } from "../command-output";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Input } from "@/components/ui/input";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { TextLink } from "@/components/ui/text-link";

type SignInDialogState = Pick<HarnessSignInState, "type" | "output" | "verification"> & {
  status: HarnessRunStatus | "starting";
};

function InputLine(props: {
  disabled: boolean;
  pending: boolean;
  onSend: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const revision = useRef(0);
  return (
    <form
      className="flex min-w-0 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        // React events cross portals; the agent form around the launcher must not submit.
        event.stopPropagation();
        if (props.disabled || props.pending || !text.trim()) return;
        const submitted = revision.current;
        void props
          .onSend(text.trim())
          .then(() => {
            if (revision.current === submitted) setText("");
          })
          .catch(() => {});
      }}
    >
      <Input
        aria-label="Code or reply"
        placeholder="Paste code"
        autoComplete="off"
        spellCheck={false}
        maxLength={4096}
        disabled={props.disabled}
        value={text}
        onChange={(event) => {
          revision.current++;
          setText(event.target.value.replace(/[\r\n]/g, ""));
        }}
      />
      <PendingButton
        type="submit"
        variant="outline"
        pending={props.pending}
        disabled={props.disabled || !text.trim()}
      >
        Send
      </PendingButton>
    </form>
  );
}

function DeviceVerification(props: {
  verification: NonNullable<SignInDialogState["verification"]>;
  onOpen: () => Promise<void>;
}) {
  const code = props.verification.message.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);
  return (
    <div className="grid gap-3">
      <p className="text-sm">{props.verification.message}</p>
      {code && (
        <InputOTP
          readOnly
          value={code[0].replace("-", "")}
          maxLength={8}
          aria-label="Device verification code"
          inputMode="text"
        >
          <InputOTPGroup>
            {[0, 1, 2, 3].map((index) => (
              <InputOTPSlot key={index} index={index} />
            ))}
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup>
            {[4, 5, 6, 7].map((index) => (
              <InputOTPSlot key={index} index={index} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      )}
      <TextLink href={props.verification.url} onClick={() => void props.onOpen().catch(() => {})}>
        Open verification page
      </TextLink>
    </div>
  );
}

export function SignInDialog(props: {
  label: string;
  state: SignInDialogState;
  error: Error | null;
  sending: boolean;
  onSend: (text: string) => Promise<void>;
  onCancel: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const terminal = props.state.type === "terminal";
  return (
    <CommandDialog
      title={`Connect ${props.label}`}
      description={
        terminal
          ? "Open the link below, then paste the code you get."
          : `Your credentials stay with ${props.label} on this desktop.`
      }
      status={props.state.status}
      messages={{
        starting: `Starting ${props.label}`,
        running: terminal ? `Waiting for ${props.label}` : "Finish in your browser",
        succeeded: `${props.label} account connected`,
        failed: "Couldn't connect. Check the output and try again.",
      }}
      error={props.error}
      errorDescription={`We couldn't reach ${props.label}. Try again.`}
      onCancel={props.onCancel}
      onRetry={props.onRetry}
      onClose={props.onClose}
    >
      {terminal ? (
        <div className="grid min-w-0 gap-3">
          <OutputLog output={props.state.output} label={`${props.label} sign-in output`} />
          <InputLine
            disabled={props.state.status !== "running"}
            pending={props.sending}
            onSend={props.onSend}
          />
        </div>
      ) : (
        props.state.verification && (
          <DeviceVerification
            verification={props.state.verification}
            onOpen={() => props.onSend("")}
          />
        )
      )}
    </CommandDialog>
  );
}
