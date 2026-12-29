import { changeCareers } from "./careers/changes.ts";
import { chiefOfStaff } from "./careers/chief-of-staff.ts";
import { fullNotebook, rollingInterest } from "./careers/long-memory.ts";
import { meetingFollowUp } from "./careers/meeting-follow-up.ts";
import { operationsMonth } from "./careers/operations-month.ts";
import { outcomeLearningCareers } from "./careers/outcome-learning.ts";
import { quietSignals } from "./careers/quiet-signals.ts";
import { recoveryLearningCareers } from "./careers/recovery-learning.ts";
import { returningInterest } from "./careers/returning-interest.ts";
import { reviewCleanup } from "./careers/review-cleanup.ts";
import { roleChange } from "./careers/role-change.ts";
import { roleWatchCareers } from "./careers/role-watch.ts";
import { creativeDetour, scopedLearningCareers } from "./careers/scoped-learning.ts";
import { taskVariantWatch } from "./careers/task-variant-watch.ts";

export const careers = [
  chiefOfStaff,
  fullNotebook,
  rollingInterest,
  meetingFollowUp,
  operationsMonth,
  quietSignals,
  returningInterest,
  reviewCleanup,
  ...roleWatchCareers,
  roleChange,
  ...changeCareers,
  ...scopedLearningCareers,
  creativeDetour,
  ...outcomeLearningCareers,
  ...recoveryLearningCareers,
  taskVariantWatch,
];
