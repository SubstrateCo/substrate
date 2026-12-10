import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { GoogleProduct } from "@substrate/contracts/integrations/google";

import { api } from "../client";

export const createGoogleLinkTicket = ({ data, signal }: ApiInput<{ product: GoogleProduct }>) =>
  readResult(api.integrations.google["link-tickets"].$post({ json: data }, { init: { signal } }));

export const createBrowserGoogleLinkTicket = ({
  data,
  signal,
}: ApiInput<{ product: GoogleProduct }>) =>
  readResult(
    api.integrations.google["browser-link-tickets"].$post({ json: data }, { init: { signal } }),
  );
