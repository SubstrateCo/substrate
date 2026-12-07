/** The new agent flow: the harness, then its model, then the details. */
export const newAgentSteps = [
  {
    label: "Runtime",
    next: "Next: Model",
    description: "Choose the agent that does the work. It runs on your desktop with your account.",
  },
  {
    label: "Model",
    next: "Next: Details",
    description: "Choose the model it thinks with. You can change it later.",
  },
  {
    label: "Details",
    next: "Create agent",
    description: "Name it and say what it should help with. You can change everything later.",
  },
] as const;

export const defaultModelLabel = "Default model";
export const sameModelLabel = "Same as the agent's model";
