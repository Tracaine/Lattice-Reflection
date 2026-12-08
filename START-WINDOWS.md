# Lattice Reflection • Windows preview

1. Extract the entire Windows x64 ZIP to a new folder. Open
   `Lattice-Reflection/Lattice-Reflection.exe`. This is an unsigned portable
   build. Keep its files together; don't disable system protections if blocked.
2. Drag the avatar out of the way. Right-click it for **Open Chat**, **Settings**,
   **Dance**, **Mute**, **Stop**, and **Quit**. Closing chat leaves the avatar
   and conversation running.
3. Send a short message. The offline mock works immediately without keys or
   internet. Its repeated line is a demo, not an AI model. **Enable voice** and
   **Test Windows voice** check audio. For spoken real replies, also enable
   **Speak replies with Windows voice (offline)** in Character settings.

## Connect your usual model

For LM Studio, load your model and start the server on this PC. In **Character
settings**, choose **LM Studio** and enter the exact model ID from LM Studio.
Use port 1234 unless your local server uses another; for a full URL save the
shared LM Studio connection first. For an OpenAI-compatible service, save its
API base under **Provider connections**, choose **Compatible endpoint**, and
enter the exact model ID. Enter optional keys in the app's **Provider keys**
panel, never in GitHub. OpenRouter Free is an explicit alternative; it requests
only zero-priced routes and doesn't fall back to paid models. Dialogue,
microphone transcription and speech are separately configured.

## Memory, files and saved chat

- **New Conversation** keeps the earlier chat in the picker. Edit and
  regenerate to replace the active tail; superseded text stays in **Previous
  versions**. Permanent deletion is a separate confirmed action.
- Click **Remember** on one of your own messages, review the concrete past
  event and save. **Saved episodes** lets you edit, remove or inspect the
  original message. Reflection can send relevant episodes to a direct model
  in a later chat and shows the episodes sent with the latest reply. It does
  not automatically infer moods or turn recollections into character
  instructions. Editing/removing the source stops that episode from being
  recalled until you approve an updated one. Authored reference notes are separate.
- With a direct model, attach one UTF-8 text or Markdown file up to 24 KB to a
  turn. Review its name before sending. Reflection keeps the file with that
  message and sends it again only when regenerating that turn. A file is not a
  memory or lorebook entry. Images/PDFs are not supported in this preview.
- **Settings → Build and logs** shows the build ID and opens local diagnostics.
  **Data backup** copies the local database; avatar files are separate. A hosted
  model receives the prompt material you choose to use with it; the SQLite
  files and provider keys are never written to diagnostics.

No old Sanctuary frontend or backend is needed for the standalone app. The
optional Sanctuary route uses the existing external service for one explicitly
bound companion and its separate memories. Live qualification of that bridge
is independent of the standalone build.
