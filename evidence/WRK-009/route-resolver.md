# WRK-009: standalone route resolver

Base: published `origin/rook/desktop` at `10dfb64ce5539b65420a0728b53ce0d0e3fe7b6c`, clean checkout. Contribution branch: `work/wrk-009-route-resolver`.

Implemented in `packages/inference/routing/index.ts`: complete role binding resolution by character+channel, character, channel, application; seeded director/rules and memory/disabled defaults when no binding exists; explicit disabled winner handling; validation of selected role mode, profile/connection availability, numeric limits and requested capabilities; immutable per-turn copies of route, profile, connection and parameters. The winning scope never falls through on an error. The resolver does not read credentials or call a provider.

Offline tests use `examples/mock-configuration.json` and cover precedence, character/role isolation, disabled/invalid/ambiguous winning bindings, capability rejection and selection stability after settings edits.

## Commands and results

- `pnpm install --frozen-lockfile` — passed (107 packages, lockfile unchanged).
- `pnpm exec vitest run tests/integration/route-resolution.test.ts` — passed: 1 file, 5 tests.
- `pnpm typecheck` — passed (`tsc -p tools/tsconfig.json`).
- `pnpm check:boundaries` — passed (`Contract and chat UI import boundaries passed`).

The first focused test run failed because the seed already contained a Rowan character+channel override; the test now removes it in the isolated four-scope matrix. The first typecheck rejected mutation of a read-only test catalog; the fixture now has a mutable test type. Both checks passed after correction.

## Open integration work

The resolver is deliberately not connected to storage, the desktop route UI, gateway, or session lifecycle. WRK-008 and the remaining WRK-009 integration and acceptance matrix are still open. Adapter-specific options require an adapter validator; the standalone resolver rejects nonempty unvalidated `adapterOptions`. It does not test endpoint/model availability through a network call. The caller must store the selected snapshot with the turn and reuse it through completion.

Desktop preview integration: existing character settings are projected onto the
private resolver at send time; model and route revisions are stamped into the
saved turn, without logging keys or message text. Switching characters asks
the current reply to stop, finishes its original transcript, then opens the
other chat. Both offline characters still use the bundled spoken demo.
This is the dialogue path only; optional model-based roles and provider
accounting are not wired by this checkpoint.
