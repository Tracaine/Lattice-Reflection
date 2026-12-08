# WRK-011: offline tests of the current desktop OpenRouter path

Status: **partial**. Base: clean `origin/rook/desktop` at `10dfb64ce5539b65420a0728b53ce0d0e3fe7b6c`. Branch: `work/wrk-011-openrouter-fixtures`.

This branch adds synthetic, credential-free wire frames in `tests/fixtures/providers/openrouter/wire.ts` and regression tests in `tests/contract/compatible-provider.test.ts` for `directBackend({ kind: "openrouter" })`, the path the desktop broker actually uses. It does not modify production code or contracts. All fetch calls are stubbed; there are no live provider calls.

## Results

| Check | Offline result |
| --- | --- |
| Exact custom model ID | Pass: request body retains `author/exact-model:variant`; one fetch, no provider fallback. |
| Heartbeat comments | Pass: no text event for comments. |
| Repeated finish and final accounting frame | Pass for one `response.finished` and one visible text delta. Usage total is **blocked** (see below). |
| HTTP 200 with only a provider error | Pass: `response.started`, then `response.failed`; no raw provider error text. |
| HTTP 200 error after partial text | Pass: partial `text.delta` is retained, then `response.failed`; error frame's content is not shown. |
| Raw provider routing in output | Pass for `BackendEvent`: synthetic provider/model metadata stays out of emitted events. Companion protocol itself was not exercised by these adapter tests. |
| Late bytes after cancellation | **Gap**: the fixture `textThenLateChunk` cancels on the first `text.delta`, but receives a second `text.delta` and `response.finished`, not `response.cancelled`. The fixture is checked in as `it.fails`, so a later fix requires updating that marker. |

The direct cancellation reproduction (`pnpm exec vitest run tests/contract/compatible-provider.test.ts -t 'drops a queued late chunk'` with that test temporarily changed from `it.fails` to `it`) exited 1: actual event kinds were `[response.started, text.delta, text.delta, response.finished]`; expected `[response.started, text.delta, response.cancelled]`. The checked-in test restores `it.fails` and makes this gap visible in a green run. The smallest production fix belongs to the shared `compatible` backend: check cancellation after reads and before yielding decoded events/terminal. It is outside this branch's authorized scope.

The current desktop path returns `BackendEvent`, whose union has no usage event or usage total. Therefore “one usage total” cannot be observed or asserted here. Normalized inference `InferenceEvent` has usage, but it is not this app path; provider accounting needs integration by Rook before that acceptance check can be claimed.

## Commands

- `pnpm install --frozen-lockfile` — passed; lockfile unchanged.
- `pnpm exec vitest run tests/contract/compatible-provider.test.ts` — passed: 1 file, 12 tests (including 1 expected failure documenting the cancellation gap).
- `pnpm typecheck` — passed (`tsc -p tools/tsconfig.json`).
- `pnpm check:boundaries` — passed (`Contract and chat UI import boundaries passed`).

WRK-011 remains partial until Rook fixes the shared cancellation gap, establishes the usage contract/integration, and verifies the full adapter path. No live endpoint, key, or billing behavior was tested.

## Integration follow-up

Rook reproduced the failing cancellation check from fixture commit `bd62d35`
before changing production code. The shared reader now checks the turn signal
after reads and after yielding decoded output, and abort releases a pending
body read. The regression is now an ordinary passing test; streaming and
buffered pending-read tests verify cancellation and reader cleanup. The full
local suite passed (70 tests), alongside typecheck, boundaries, and desktop
bundle. This verifies local suppression of late output, not upstream billing
or generation termination. Usage integration remains open.
