# WRK-008 avatar switch checkpoint

The desktop import retains the currently rendered rig and saved selection on a
failed candidate. The existing character switch still stops old playback and
rebuilds the stage in a fresh presentation scope. Avatar selection stays
independent from chat/provider settings. The package-level smoke test covers
valid VRM import, a candidate that passes metadata but cannot render, switching
between characters, and persistence after relaunch.

The enclosing branch passed typecheck, 63 local tests, import boundaries and
desktop bundling; packaged Windows verification is a separate run. Profile
revision conflict handling and broader rapid-switch/voice qualification remain
open. No dialogue provider integration was added in this checkpoint.
