import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { linkMetadataInput } from "@substrate/contracts/urls/input";

import { api } from "../client";
import type { z } from "zod";

export const getLinkMetadata = ({ data, signal }: ApiInput<z.input<typeof linkMetadataInput>>) =>
  readResult(api.links.metadata.$post({ json: data }, { init: { signal } }));
