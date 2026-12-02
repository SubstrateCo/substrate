import type { crmList } from "@substrate/contracts/crm/input";

import type { z } from "zod";

export type RecordListInput = Omit<z.input<typeof crmList>, "limit">;
