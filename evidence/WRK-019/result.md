# WRK-019 bounded import checkpoint

- Single-file VRM 1.0 only. The main process reads and bounds the user's chosen
  asset without writing the original. It stages an expiring candidate; the
  renderer prepares it without detaching the active rig. Only successful
  preparation requests a persistent selection.
- The selected object is stored by SHA-256, shared if identical, and the
  per-character selection pointer is replaced atomically. Existing preview
  .vrm files continue to load. "Use Pip" changes the pointer without deleting
  older objects. Hash mismatch or a corrupt pointer is reported.
- The metadata preflight checks declared geometry, skeleton and decoded
  texture budgets. The current preview file limit remains 25 MiB. The stage
  lists only the mouth and blink targets detected in the active rig, and warns
  if voice will play without lip sync. This is a preview, not a mapping editor.
- Verified locally: TypeScript, 63 contract/unit/integration tests, import
  boundaries, desktop bundle and Playwright collection. Four focused tests
  cover candidate transaction scope, disposal, limits, and preparation of a
  generated VRM with and without a mouth expression. No distribution or
  private character art is used. The packaged Windows test is separate.
- Remaining: full mapping editor, directory-based packages, stricter
  admission coverage where required by the spec, practical disk cleanup for
  unreferenced objects, and measured behavior with representative production
  assets. Do not use these fixture results as a performance or art-quality
  sign-off.
