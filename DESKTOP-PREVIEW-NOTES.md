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
Full route precedence and protected key entry are not implemented. Reviewed
notes are manually saved and lexically matched; there is no diary or automatic
memory writing. Avatar assets are not included in database backup. The actual
external orchestration mapping needs the user's API contract; this preview
does not connect to it. Telegram, VRMA and Android remain deferred.

The included mock audio is an offline, synthetic demonstration line, not a
recording from the reference product or a copy of its avatar or code.
