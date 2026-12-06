# WRK-011 — OpenRouter adapter

Status: proposed. No implementation evidence exists yet.

- Requirements: REQ-005, REQ-008
- Decisions: DEC-004, DEC-010
- Prerequisites: WRK-009
- Scoped question: None
- Owner: implementing agent for this package

## Outcome and starting evidence

Deliver openrouter adapter as the bounded contribution described below. Start from blueprint revision 1. Read the charter, referenced contracts and this package; inspect the actual code revision, dirty changes and prerequisite evidence before acting. A dependency is not complete because its document exists.

## Allowed scope

- packages/inference/adapters/openrouter-chat/**
- tests/contract/providers/openrouter-chat.test.ts
- tests/fixtures/providers/openrouter/**

Non-goals: No automatic alternate provider connection or promise that abort stops upstream billing.

Preserve INT-001–011 as applicable and INV-001–012. In particular, do not leak provider types into the companion protocol or reuse a cancelled presentation epoch. A required contract change must update the upstream blueprint and affected tests explicitly.

## Ordered work

1. Map exact routed model IDs and validated private adapter options.
2. Normalize comment heartbeats, repeated finish/usage and 200-stream error events.
3. Expose configured server-routing policy in diagnostics without mixing it with client fallback.

## Acceptance

- Repeated finish_reason causes one terminal and one usage total.
- An error-only 200 response is failed, partial output retained, cancellation drops late chunks.
- No raw routing object appears in companion protocol.

Planned commands (created by WRK-001 where applicable; **not run in this drafting session**):

~~~text
pnpm exec vitest run tests/contract/providers/openrouter-chat.test.ts
~~~

## Evidence and recovery

Record code revision, commands/results, fixtures or measured traces, limitations and any blueprint changes in evidence/WRK-011/result.md. Do not include credentials or private conversations. Unit/fixture passes and live/visual checks are distinct evidence.

On failure, preserve the last working path and user data. Revert only this package's owned edits when appropriate; restore a verified backup for schema changes rather than deleting a database. Keep incomplete work marked partial/blocked and state the smallest next action.

## Completion and handoff

- Code revision: none yet.
- Acceptance evidence: none yet.
- Checks run: none yet.
- Deviations: none recorded.
- Next package: select a dependent package whose prerequisites actually passed, using blueprint.json.