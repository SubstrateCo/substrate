import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";
import type { RecordListInput } from "../records/input";

export const listContacts = ({ data, signal }: ApiInput<RecordListInput>) =>
  readResult(api.contacts.$get({ query: { ...data, limit: "100" } }, { init: { signal } }));
export const getContact = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; entityId: string }>) =>
  readResult(api.contacts.record.$get({ query: data }, { init: { signal } }));
export const mutateContact = ({ data, signal }: ApiInput<ContactWrite>) =>
  readResult(api.contacts.mutations.$post({ json: data }, { init: { signal } }));
export const listCompanies = ({ data, signal }: ApiInput<RecordListInput>) =>
  readResult(
    api.contacts.companies.$get({ query: { ...data, limit: "100" } }, { init: { signal } }),
  );
export const getCompany = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; entityId: string }>) =>
  readResult(api.contacts.company.$get({ query: data }, { init: { signal } }));
export const mutateCompany = ({ data, signal }: ApiInput<CompanyWrite>) =>
  readResult(api.contacts.companies.mutations.$post({ json: data }, { init: { signal } }));
