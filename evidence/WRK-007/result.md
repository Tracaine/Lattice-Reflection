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
