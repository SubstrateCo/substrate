# Agent-work contracts

- Define transitions in `machines/`. Compare against the event's `from` states in the write predicate and set its `to` state atomically.
- Register triggers in `triggers/registry.ts`. Only the registry assigns the stored lane.
- The host supplies `TurnContext`. Never accept it from the model.
