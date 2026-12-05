# Lattice-Reflection: Windows preview

This is an unsigned portable preview for Windows 10/11 x64, not an installer.
Keep the files together. The built-in demo needs no network, model, API key,
microphone, or avatar file. Nothing is sent to a provider unless you configure one.

1. Extract the whole ZIP to a new folder. If your download contains a second ZIP,
   extract that too. Open the Lattice-Reflection folder and double-click
   Lattice-Reflection.exe. If Windows blocks the launch, report the exact message;
   don't disable security protections.
2. In Aster's chat, click **Enable voice**, type “Reflection playtest”, then hit
   **Send**. The scripted reply should show up in pieces. Pip should visibly move
   its mouth while the test voice plays. The same line is spoken for each reply in
   offline mode. It's a fixture, not a real model.
3. Send another line and hit **Stop** while Pip is talking. Sound and mouth movement
   should stop, while the text already on screen stays.
4. Choose **Rowan** under Character. Aster's chat should not be there. Send Rowan a
   line and switch back to Aster. Aster's earlier lines should still be there.
5. Close and reopen the app, then check that both chats are still there. Let me
   know whether the mouth looked in sync and what happened on any failed step.
   An error message or a screenshot is enough. No code or terminal needed.

## Optional: offline motion test

Open **Activity diagnostics** beneath the avatar. Try **Channel connected**
(first, it should stay idle), **Incoming message** (phone), **Reply processing**
(typing), then **Reply sent** (phone, then idle). You can try **dance** during
speech, and **Stop** clears the pose and voice. The activity readout reports
what rendered. These controls do not send messages, generate replies, or
call a provider. Pip supports the demonstration poses; imported rigs may not.

## Optional: OpenRouter Free for development

In **Provider keys**, save your key under **OpenRouter dialogue**. Under
**Character settings**, select **OpenRouter Free (development)** and save.
No model ID is needed. Send a short, non-private message. The free router can
select a different model per turn, so it is useful for integration smoke checks,
not for repeatable character or quality comparisons.

This is an explicit hosted choice, not the default. It sends recent context
and any matching reviewed notes to OpenRouter. The preset pins
`openrouter/free` and requests zero-priced prompt, completion, and per-request
routing. Reflection will not retry with a paid model. If free capacity is
unavailable, wait or explicitly switch to LM Studio or the offline mock.
Keep independent OpenAI speech off if you want this test to use no paid APIs.

For a one-request developer smoke test with a key already in the environment,
run `node tools/smoke-openrouter-free.mjs` from the project folder with Node 24.
It sends only a fixed synthetic prompt, never a local conversation or notes.

## Optional: real text via LM Studio

In LM Studio, load a chat model and start its local server on this Windows PC.
In Reflection open **Character settings**, select LM Studio, enter the exact model
ID shown by LM Studio and its local port (usually 1234), then save. The desktop
app connects to loopback only. Enable Buffered response if your local model
doesn't provide a usable streaming response. This replaces the scripted text,
not the voice. Real dialogue stays silent unless separately configured for speech.

## Optional: hosted providers

1. In **Provider keys**, select the intended provider and enter that key in the
   app. Use a separate entry under **OpenAI speech and transcription** if you
   plan to enable voice; there is no automatic reuse of the dialogue key.
   Never paste keys into chat or GitHub. Saving a key does not make a request.
2. In **Character settings**, select a dialogue provider and exact model ID
   and save. To use OpenAI speech, enable it separately, choose a voice, and
   click **Enable voice** on the stage. Speech is generated and may incur API charges.
3. For microphone input, hold **Hold to talk** (Space also works when focused)
   and release to transcribe. You can also use **Start recording** / **Stop recording**.
   The result is an editable draft; click **Send** when you're ready.
   **Cancel microphone** discards an in-progress capture or transcription.

The chosen dialogue provider receives the current message, recent turns and
matching notes. OpenAI speech receives text for synthesis or microphone audio
you explicitly record and release. The offline preview is still the default.

Keys saved in the app are encrypted for the current Windows account and kept
out of chat backups. You can remove them in **Provider keys**. Developers can
still supply OPENAI_API_KEY, OPENROUTER_API_KEY, LM_STUDIO_API_KEY or
OPENAI_SPEECH_API_KEY in the app's launch environment; a saved key takes
precedence over the corresponding variable.

## Build from source (for developers)

Use Node.js 24 and the pnpm version pinned in package.json. In the project root:

    pnpm install --frozen-lockfile
    pnpm typecheck
    pnpm check:boundaries
    pnpm test
    pnpm build:test
    pnpm --filter @open-companion/desktop start

To package on Windows x64, run `node tools/package-windows.mjs` after the build.
To test the development executable, close any other copy of the app and run
`pnpm --filter @open-companion/desktop e2e`. The tests use temporary profiles.
This portable preview keeps its live data in Lattice-Reflection-Preview under
your Windows application-data folder, separate from earlier development builds. The in-app database backup saves chats, profiles
and notes, not imported avatar files. Keep copies of your original VRM assets.
