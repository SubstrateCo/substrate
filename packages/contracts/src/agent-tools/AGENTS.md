# Agent tools and policy

See [Data access and new systems](../../../../docs/data-layer.md) before adding data tools or a domain. It distinguishes public tool contracts from internal object APIs and lists the shared registration and replay boundaries.

- Load `mcp-tool-design` before changing tools, descriptions, skills, app guides, agent instructions, or policy.
- Agents publish only through `reply`. Assistant text outside tools is the owner-only transcript; a turn with nothing useful to publish ends quietly.
- Tools with `approval: "owner"` produce a stored proposal and `APPROVAL_PENDING`, not immediate execution.
- Runtime policy lives in `policy.ts`. Bump `POLICY_VERSION` for every text change and describe it in `policyChanges`; open sessions receive it next turn. Raise `POLICY_ROTATE_BELOW` only when they must rotate to fresh context.
- Optional-app knowledge belongs only in its guide in `skills/`. General instructions and core tools must not name optional apps.
- Tool/instruction changes need tool evals; memory and subscription changes also need evolution evals. Ask for explicit consent before running either, as required by the root instructions.
