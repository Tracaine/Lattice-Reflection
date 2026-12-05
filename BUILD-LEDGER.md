# Reflection: 24-recipe build ledger

Scope: all numbered [work items](work-items/), with checkpoints on `rook/desktop`. A shipped implementation is not automatically evidence for every acceptance check. This ledger tracks the implementation and qualification gaps without changing the original acceptance criteria. No closure inferred from this table alone.

| Recipe | Evidence in hand | Remaining work or verification |
| --- | --- | --- |
| 001 Contracts and mocks | [Completed](evidence/WRK-001/result.md); current typecheck/contract/boundary suite passes | Recheck on final release |
| 002 Transactional store | [Completed](evidence/WRK-002/result.md); storage fixtures pass on current revision | Recheck on final release |
| 003 Desktop text | [Windows text/restart](evidence/WRK-003/result.md) | OS-level denial and process-wide outbound audit |
| 004 Avatar renderer | [Rig fixtures](evidence/WRK-004/result.md), Windows launch and human playtest | Record hardware and frame timings |
| 005 PCM clock | [Worklet fixtures](evidence/WRK-005/result.md), simulated drift tests, user heard playback | Measure device-level timing and verify other open checks in result |
| 006 Mock speech | Windows playtest: intelligible voice, synchronized-looking mouth, Stop cut both; fixed phrase is “Hello. This is an offline mock reply.” PCM SHA-256: `c546ca239a71e9b41f83ac50d735951151b39866573de5fac777b57cae3f101f` | Explicit segmentation/cues, generation provenance, and cancel/new input/audio failure checks. Preview currently fetches a fixed PCM asset after text final |
| 007 Director | [Policy, renderer, and mock-channel fixtures](evidence/WRK-007/result.md) | Bind policy to session/epoch, reports/resync, local input and end-to-end desktop channel simulation |
| 008 Characters and history | Two scoped editable characters, paging/search and persistence; switching and stop observed | Verify rapid switching, failed avatar activation retaining previous rig, and complete offline import flow |
| 009 Gateway and routes | Mock/loopback/OpenAI/OpenRouter profiles, protected Windows keys and basic SSE fixtures | Full route precedence, validation/freezing, role bindings, full SSE matrix and export scrub |
| 010 OpenAI chat | Chat Completions adapter and normalized provider fixtures | Check full refusal/error/usage/timeout/cancel matrix; label live unverified |
| 011 OpenRouter | Adapter fixtures and user's live OpenRouter Free text turn | Check repeat finish/usage, error-only 200, partial failure and no-leak matrix |
| 012 LM Studio | Explicit loopback and packaged Windows local fixture including token | Finish buffered profile and failure matrix; test LM Studio itself separately |
| 013 Reviewed memory | Scoped reviewed notes and basic lexical retrieval | Proposal lifecycle, source invalidation, channel-aware context budgeting and diary |
| 014 Real speech | Independent OpenAI speech wire adapters and fixture tests | Full service/segment credit and timing matrix; optional live quality evidence requires explicit configuration |
| 015 External session | In-process mapped text/PCM fixture and no replay checks | Complete desktop seam, actual playback/no-double-TTS parity, and reconnect checks |
| 016 Windows release | Portable x64 package and four packaged E2E on last released preview | End-to-end final release gate including crash, backup, import, a11y and hardware quality |
| 017 Telegram | Mock-only channel groundwork in 007 | Optional Telegram integration, deduplication/outbox and simulation; no live messages without authorization |
| 018 Android feasibility | Shared packages exist | Runnable feasibility harness, lifecycle and actual performance evidence |
| 019 VRM import | Initial bounded VRM 1.0 import and warning/fallback | Harden limits, safe asset persistence, per-model mapping preview, and failed-load rollback |
| 020 Push-to-talk | Hold-to-talk with permission, explicit cancel and editable draft | Physical microphone and keyboard/cancel/duplicate/permission acceptance |
| 021 Data portability | SQLite backup and next-launch restore | Credential-free complete export/import, assets, deletion/purge and failure-preservation checks |
| 022 Accessibility and measurement | Frame diagnostic and basic accessible controls | Full accessibility, hardware budgets and latency breakdown |
| 023 VRMA and motion | Procedural fallback in 007 | Validated VRMA clip import/playback, ownership, licenses and measured budgets |
| 024 Actual orchestration API | Mock seam only | Sanctuary is not callable; do not invent its contract. Preserve mock and surface unsupported features; qualify actual mapping once contract and endpoint exist |

Evidence for Bill's offline and OpenRouter tests comes from his December 5, 2026
playtest. It does not establish paid voice quality, hardware performance budgets,
or quality of the free model. Continue with WRK-006 gaps and WRK-007 wiring,
then advance eligible recipes without waiting on unavailable live services.
