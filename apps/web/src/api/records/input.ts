import type { contactsList } from "@substrate/contracts/contacts/input";

import type { z } from "zod";

export type RecordListInput = Omit<z.input<typeof contactsList>, "limit">;
