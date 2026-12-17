import { useId, useRef, useState, type ReactNode, type Ref } from "react";

import { pictureAccept, pictureMaxSize, validateFiles } from "./file-validation";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Field, FieldDescription, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "cn";

interface FileUploadProps {
  disabled?: boolean;
  label: string;
  preview: ReactNode;
  actions?: ReactNode;
  error?: string | null;
  pending?: boolean;
  chooseButtonRef?: Ref<HTMLButtonElement>;
  framed?: boolean;
  onFiles: (files: File[]) => void;
}

export function FileUpload({
  disabled = false,
  label,
  preview,
  actions,
  error: externalError,
  pending = false,
  chooseButtonRef,
  framed = true,
  onFiles,
}: FileUploadProps) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [ownError, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const error = ownError ?? externalError ?? null;
  const blocked = disabled || pending;
  function select(files: File[]) {
    if (blocked || !files.length) return;
    const invalid = validateFiles(files, { accept: pictureAccept, maxSize: pictureMaxSize });
    setError(invalid);
    if (!invalid) onFiles(files);
  }
  const describedBy = error ? `${id} ${id}-error` : id;
  return (
    <Field>
      <FileUploadLayout
        framed={framed}
        preview={preview}
        descriptionId={id}
        data-dragging={dragging || undefined}
        className={cn(error && "border-destructive", dragging && "border-primary bg-accent")}
        onDragOver={(event) => {
          event.preventDefault();
          if (!blocked) setDragging(true);
        }}
        onDragLeave={(event) => {
          // Moving over a child fires dragleave on the parent; only leaving the area counts.
          // SAFETY: relatedTarget is the element the pointer entered, a DOM Node or null.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          select(Array.from(event.dataTransfer.files));
        }}
        picker={
          <Input
            ref={input}
            type="file"
            hidden
            tabIndex={-1}
            aria-label={label}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            accept={pictureAccept}
            disabled={blocked}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              select(files);
            }}
          />
        }
      >
        <PendingButton
          ref={chooseButtonRef}
          type="button"
          variant="outline"
          disabled={blocked}
          pending={pending}
          aria-describedby={describedBy}
          onClick={() => input.current?.click()}
        >
          {label}
        </PendingButton>
        {actions}
      </FileUploadLayout>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}

export function FileUploadLayout({
  className,
  framed = true,
  preview,
  picker,
  children,
  descriptionId,
  ...props
}: React.ComponentProps<"div"> & {
  framed?: boolean;
  preview: ReactNode;
  picker?: ReactNode;
  descriptionId?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg transition-colors duration-150 ease-out sm:flex-nowrap sm:gap-4",
        framed && "border border-dashed p-3",
        className,
      )}
      {...props}
    >
      {preview}
      <div className="contents min-w-0 flex-1 gap-2 sm:grid">
        {picker}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
        <div className="basis-full">
          <FieldDescription id={descriptionId}>
            Drop an image here. JPEG, PNG, or WebP, up to 5 MB.
          </FieldDescription>
        </div>
      </div>
    </div>
  );
}
