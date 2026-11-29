import type { contextEntity } from "@substrate/contracts/context/input";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";
import type { z } from "zod";

export const getActivity = ({ data, signal }: ApiInput<z.input<typeof contextEntity>>) =>
  readResult(api.context.activity.$get({ query: data }, { init: { signal } }));
