# Desktop preview implementation record

This branch extends the published WRK-005 branch. It leaves the original design
registry and both upstream branches intact. See START-WINDOWS.md for the
walkthrough and the Windows workflow for executable-level test evidence.

## Implemented here

- Offline streamed chat with a demonstration character, packaged PCM speech,
  playback-clock mouth movement, a Stop button, and restart-safe transcripts.
- Two independently scoped editable demo characters, searched/paged history,
  editable reviewed notes, and local VRM 1.0 import with a built-in fallback.
- Explicit per-character text selection for mock, LM Studio, OpenAI and OpenRouter;
  separate optional OpenAI synthesis/transcription. These integrations do not
  automatically route a failed request to a different provider.
- Local SQLite database backup and next-launch restore, with the previous
  database preserved. This is not complete project export; imported VRMs are
  separate. The preview uses Node's built-in SQLite rather than adding an
  Electron native extension; the table migration checks are retained.
- Portable Windows x64 packaging, test instructions and a Windows CI recipe.
  The test executable can also be exercised with a temporary app profile.

## Still open

This is not a sign-off on M0 or M1. Windows startup and hands-on voice/rendering
quality need Windows evidence. Package layout and Windows executable format can
be verified cross-platform, but that is not a Windows launch. Real model and
speech accounts and a user-supplied VRM are not exercised by the offline tests.
Full route precedence is not implemented. Reviewed
notes are manually saved and lexically matched; there is no diary or automatic
memory writing. Avatar assets are not included in database backup. The actual
external orchestration mapping needs the user's API contract; this preview
does not connect to it. Telegram, VRMA and Android remain deferred.

The included mock audio is an offline, synthetic demonstration line, not a
recording from the reference product or a copy of its avatar or code.

## Offline acceptance and provider/voice swath

Bill ran the first portable artifact on his Windows PC on December 5, 2026.
Pip's voice was audible and his mouth looked reasonably in sync to Bill.
Stop cut speech and movement mid-line. Rowan behaved the same way, and each
character retained their own conversation after relaunch. This is hands-on
evidence for the offline experience, not a claim about a production voice.

The next swath added in-app Windows-protected credentials, a separate speech
adapter that checks and normalizes PCM (including uneven network chunk
boundaries), and permission-gated hold-to-talk with an editable draft and
explicit cancellation. Saving a key alone does not call any provider. The CI
suite exercises the packaged app with an actual loopback HTTP connection and
an encrypted fixture key, not a paid service. Provider request/response
fixtures cover the hosted speech wire format without contacting a live account.

Remaining: hosted providers and physical microphone/voice quality still need
live tests; synthesis currently starts playback only after its bounded utterance
is downloaded. Full route precedence, a diary, comprehensive export/deletion
and the actual external orchestration connection are not implemented yet.

The external-session boundary is additionally exercised against an original
in-process fixture (not the user's API). It verifies explicit context ownership,
mapped conversation scope, ordered text and PCM, and no replay on disconnect
or cancellation. No desktop setting points at an external session yet.

## Development dialogue choice

The live Sanctuary stack has no callable API and is not used. OpenRouter Free
is an explicit development preset. LM Studio remains the intended local route;
the offline mock is still the default. The preset uses the existing Chat
Completions stream rather than introducing a second response protocol. See
the [Free Models Router](https://openrouter.ai/openrouter/free) and
[provider price limits](https://openrouter.ai/docs/guides/routing/provider-selection#pricing-limits).
