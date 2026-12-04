import { useState } from "react";

import { TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";

export type CompanyDraft = {
  name: string;
  website: string | null;
  domain: string | null;
  summary: string;
};

export function CompanyForm({
  company,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  company?: CompanyDraft;
  pending: boolean;
  error: Error | null;
  onSubmit: (draft: CompanyDraft) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(company?.name ?? "");
  const [website, setWebsite] = useState(company?.website ?? "");
  const [domain, setDomain] = useState(company?.domain ?? "");
  const [summary, setSummary] = useState(company?.summary ?? "");
  const validWebsite = website.trim() === "" || /^https?:\/\/\S+$/i.test(website.trim());
  const dirty =
    name !== (company?.name ?? "") ||
    website !== (company?.website ?? "") ||
    domain !== (company?.domain ?? "") ||
    summary !== (company?.summary ?? "");
  return (
    <FormSheet
      title={company ? "Edit company" : "New company"}
      description={company ? undefined : "Every member of the workspace can see and edit it."}
      saveLabel={company ? "Save" : "Create"}
      dirty={dirty}
      pending={pending}
      canSave={name.trim().length > 0 && validWebsite}
      error={error}
      onClose={onClose}
      onSave={() =>
        onSubmit({
          name: name.trim(),
          website: website.trim() || null,
          domain: domain.trim() || null,
          summary,
        })
      }
    >
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        maxLength={300}
        autoFocus={!company}
      />
      <TextField
        label="Website"
        value={website}
        onChange={setWebsite}
        placeholder="https://example.com"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        error={validWebsite ? null : "Start with http:// or https://."}
      />
      <TextField
        label="Domain"
        value={domain}
        onChange={setDomain}
        placeholder="example.com"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={253}
      />
      <TextField
        label="Summary"
        value={summary}
        onChange={setSummary}
        multiline
        maxLength={20000}
      />
    </FormSheet>
  );
}
