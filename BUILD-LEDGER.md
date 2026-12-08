# Reflection: 24-recipe build ledger

Scope: all numbered [work items](work-items/), with checkpoints on `rook/desktop`. A shipped implementation is not automatically evidence for every acceptance check. This ledger tracks the implementation and qualification gaps without changing the original acceptance criteria. No closure inferred from this table alone.

| Recipe | Evidence in hand | Remaining work or verification |
| --- | --- | --- |
| 001 Contracts and mocks | [Completed](evidence/WRK-001/result.md); current typecheck/contract/boundary suite passes | Recheck on final release |
| 002 Transactional store | [Completed](evidence/WRK-002/result.md); storage fixtures pass on current revision | Recheck on final release |
| 003 Desktop text | [Windows text/restart](evidence/WRK-003/result.md) | OS-level denial and process-wide outbound audit |
| 004 Avatar renderer | [Rig fixtures](evidence/WRK-004/result.md), Windows launch and human playtest | Record hardware and frame timings |
| 005 PCM clock | [Worklet fixtures](evidence/WRK-005/result.md), simulated drift tests, user heard playback | Measure device-level timing and verify other open checks in result |
| 006 Mock speech | [Reproducible spoken fixture, sample-clock mouth and cancellation tests](evidence/WRK-006/result.md); earlier Windows human playtest | Full broker speech-event integration and end-to-end interruption/failure matrix |
| 007 Director | [Policy, renderer, scoped resync and desktop mock channel](evidence/WRK-007/result.md) | Finish motion transitions and verify optional model behavior through its route |
| 008 Characters and history | [Two independent chats and guarded avatar replacement](evidence/WRK-008/avatar-switch-checkpoint.md) | Switching during a reply now cancels and preserves the old chat; broader acceptance remains open |
| 009 Gateway and routes | [Frozen desktop dialogue route](evidence/WRK-009/route-resolver.md), protected Windows keys and SSE fixtures | Non-dialogue wiring, usage accounting and export scrub |
| 010 OpenAI chat | Chat Completions adapter and normalized provider fixtures | Check full refusal/error/usage/timeout/cancel matrix; label live unverified |
| 011 OpenRouter | [Offline normalization and cancellation regression](evidence/WRK-011/result.md); live OpenRouter Free text turn | Normalize usage; qualify companion-event privacy and full integration |
| 012 LM Studio | [Packaged Windows smoke with live Gemory](evidence/WRK-012/result.md); local token fixture | Finish buffered profile and failure matrix |
| 013 Reviewed memory | Scoped reviewed notes and basic lexical retrieval | Proposal lifecycle, source invalidation, channel-aware context budgeting and diary |
| 014 Real speech | Offline Windows reply synthesis and separate OpenAI speech adapters | Full service/segment credit and timing matrix; optional live quality evidence requires explicit configuration |
| 015 External session | In-process mapped text/PCM fixture and no replay checks | Complete desktop seam, actual playback/no-double-TTS parity, and reconnect checks |
| 016 Windows release | Portable x64 package and four packaged E2E on last released preview | End-to-end final release gate including crash, backup, import, a11y and hardware quality |
| 017 Telegram | Mock-only channel groundwork in 007 | Optional Telegram integration, deduplication/outbox and simulation; no live messages without authorization |
| 018 Android feasibility | Shared packages exist | Runnable feasibility harness, lifecycle and actual performance evidence |
| 019 VRM import | [Staged VRM replacement, immutable storage and mouth capability preview](evidence/WRK-019/result.md) | Embedded VRM 0.x and 1.0 supported; directory packages, saved mapping overrides, cleanup and broader hardware qualification remain |
| 020 Push-to-talk | Hold-to-talk with permission, explicit cancel and editable draft | Physical microphone and keyboard/cancel/duplicate/permission acceptance |
| 021 Data portability | SQLite backup and next-launch restore | Credential-free complete export/import, assets, deletion/purge and failure-preservation checks |
| 022 Accessibility and measurement | Frame diagnostic and basic accessible controls | Full accessibility, hardware budgets and latency breakdown |
| 023 VRMA and motion | Procedural idle and dance on imported VRM; Pip fallback | VRMA clip import/playback and measured budgets |
| 024 Actual orchestration API | Mock seam only | Sanctuary is not callable; do not invent its contract. Preserve mock and surface unsupported features; qualify actual mapping once contract and endpoint exist |

Evidence for Bill's offline and OpenRouter tests comes from his December 5, 2026
playtest. It does not establish paid voice quality, hardware performance budgets,
or quality of the free model. Advance WRK-008/009 next and revisit the remaining WRK-006/007 qualification
as their related provider, speech and motion recipes land.
