import { z } from "zod";

export const trialGrade = z.looseObject({
  scenario: z.string(),
  model: z.string(),
  success: z.boolean(),
  checks: z.array(z.looseObject({ name: z.string(), pass: z.boolean() })),
  record: z.looseObject({
    turns: z.array(z.looseObject({})),
    replies: z.array(z.string()),
  }),
});

export type TrialGrade = z.infer<typeof trialGrade>;
