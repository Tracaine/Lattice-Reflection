# WRK-012: live LM Studio smoke test on Windows

Status: partial. On December 6, 2026, Bill relayed a Codex smoke test of the
[packaged dc0f1d4 preview](https://github.com/Tracaine/Lattice-Reflection/actions/runs/47635041553).
Codex reported that the executable matched the preview artifact and rendered
normally with hardware graphics. An isolated profile streamed a synthetic
turn from live LM Studio running `google_gemma-4-26b-a4b-it`. Stop retained
partial text and marked the turn Interrupted. First visible text arrived
approximately 7–9 seconds on one longer turn, not a benchmark.

A separate isolated profile on an unused loopback port showed Failed with
a generic provider error and did not fall back to another route. No hosted
provider was needed and no server settings were changed. This smoke test
does not close the buffered-response, authentication, or failure matrix.
