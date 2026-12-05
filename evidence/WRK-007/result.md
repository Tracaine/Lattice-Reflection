# WRK-007 checkpoint (partial)

The commit containing this report adds a per-character, per-epoch deterministic
director, scriptable mock channel, capability-based mixer and procedural Pip
phone, typing, dance, nod and wave. No optional model request is made. Returned
suggestions have a strict key/enum/TTL allowlist, a turn/epoch check and a
single-use two-second deadline. Channel connectivity and off-character events
cannot produce an activity. Speech continues to own the mouth independently.

Local verification on Node 24.22.3:
- Typecheck, contract/chat UI import boundaries and desktop bundle passed.
- 53 tests passed: six director policy fixtures plus an integration trace from
  mock channel to the actual demo runtime, alongside the existing suite.
- Integration trace covers same-tick forward phases, listening preemption,
  resuming only valid intent, idle after reset and independent speech reporting.
- The renderer tests are software fixtures. No Windows rendering or hardware
  timings were measured for this checkpoint.

Still open: the desktop session continues to publish its original basic visual
intent. Wire the director into the broker and presentation epochs, bind local
input, report actual visual state back, and test full resync through the app.
Imported rigs don't have these procedural activities. Account connections,
optional model invocation and gesture/transition refinement are not part of
this checkpoint.

## Desktop wiring checkpoint

The original policy-only checkpoint passed
[packaged Windows CI](https://github.com/Tracaine/Lattice-Reflection/actions/runs/47530958862).
This follow-up connects the director to the desktop session, cancels its
leases at presentation reset/character switch, binds local microphone
activity, and reports actual rig state back through a scoped, sequenced
renderer report. Resync carries remaining TTL and the latest matching report.
Activity diagnostics provides manual and simulated channel controls. Those
controls neither generate a reply nor contact a messaging account.
Imported rigs report unsupported effects rather than borrowing Pip's report.

The follow-up passed 59 local tests, typecheck, import boundaries and desktop
bundle, including session resync, duplicate commands and reports, capture
preemption, and epoch/character isolation. The packaged Windows E2E test
additionally exercises the diagnostics end to end; its follow-up run is
separate from the local result. Still open: measured transition quality and
richer motion/crossfades, an enabled optional model route, and real messaging
channel qualification (WRK-017). The suggestion validator remains exercised
without making any live model calls.
