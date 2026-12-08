# WRK-006 checkpoint

The existing 24,000 Hz mono signed PCM fixture was reproduced byte-for-byte
from the fixed transcript “Hello. This is an offline mock reply.” using FFmpeg
7.1.5 with the Flite SLT voice. See
[reproduction script](../../tools/fixtures/freeze-mock-speech.mjs) and
[manifest](../../packages/audio/assets/mock-speech.json) for the exact command,
sample count, estimated (not phonemic) mouth envelope and SHA-256. No API,
voice account, external application assets, or microphone is needed.
The known utterance is gated on the matching speakable text; the rendered
audio cursor advances its cue envelope, with amplitude-only fallback for
uncued speech. Stop, identity change, and a new turn invalidate a pending asset
load and late worklet callbacks. Playback errors are indicated separately from
the persisted response.

The commit carrying this checkpoint passed 59 tests, strict typecheck, import
boundary checks, desktop bundle, and local byte-for-byte fixture regeneration.
Speech-turn tests cover fixed transcript and offsets, Markdown omission,
buffer and segment caps, cancellation during worklet setup and during active
playback, late callbacks and audio failure.

Bill's earlier Windows preview confirmed intelligibility, approximate timing,
Stop, and separate persistent chats by ear and eye. This is not measured
device latency or a human review of the updated mouth envelope. The worklet
credit path is exercised locally; the preview still loads the one known
utterance as a bounded asset after final text rather than brokering full
speech-start/chunk/timing/end events from incremental text. Keep that
protocol integration and the end-to-end interruption/failure matrix open.
