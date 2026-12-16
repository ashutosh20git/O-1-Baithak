# Baithak web app

`/planner` opens the event overview. `/plan` opens Assistant in the same workspace. The browser saves multiple events, checkpoints and pending reviews in IndexedDB. Undo and redo cover the current editing session. Shared access requires a configured hosted account. See the [root guide](../../README.md) for the local solver and browser checks.

Next.js landing page using the supplied wedding portrait, an animated Three.js image surface, and a fire overlay. The illustration responds to the pointer, while fabric, flame and light move continuously. This animates the still artwork procedurally; it is not a generated video. Motion respects the operating system's reduced-motion preference, and the portrait remains visible when WebGL is unavailable. The primary action opens the guest-list upload and seating-needs screen.

```powershell
cd apps/web
npm.cmd install
npm.cmd run dev
```

Open http://localhost:3000. English is the default. `config/i18n.json` also lists the 22 scheduled Indian languages. English and Hindi copy are complete; the other locales currently translate the hero heading and primary action and visibly fall back to English elsewhere. Translations should be reviewed by native speakers before release. The configuration does not cover every language spoken in India.

The `/plan` screen uploads documents to `NEXT_PUBLIC_INGESTION_URL` (default `http://localhost:4000/api/documents`). Type or dictate before or after uploading. The up arrow sends a message. The tab keeps the extracted roster for solving. Chat passes the graph key, seating facts and recent turns to the Python service. Guest-list answers have expandable source references. Table lookups use the current map. Neither changes the plan. For complex edits the service can share the latest message, seating facts, up to six recent turns and up to 80 retrieved guests' names, family labels and references with the configured provider. Previous graph answers and refused exchanges stay out of model history.

The planner asks for missing details before solving for named guests. Any additional places are anonymous. The map opens in a dialog and remains accessible from chat after closing it. Reattach lists imported before graph support to enable list questions. Deploy the updated import image, interpretation API, worker and their permissions before publishing the web build.

The interactive 3D preview uses the current room geometry, table shapes, chair offsets and venue objects. A new chat layout defaults to round tables. Heater coverage applies to the indicated tables and individual chairs can be edited in Venue. Fans are visual markers. Browsers without WebGL get a selectable table map.

The attachment removal button clears the list, related chat, map and guest rules in this draft. Uploaded objects and their derived graphs remain in storage.

**View knowledge graph** reads the saved graph through the authenticated interpretation route using the `graph` action. This bypasses model routing. The explorer shows six guests per page on desktop and four on mobile. Search and filters cover the entire list. **Show in graph** opens a chat answer’s matched guests, including matches beyond the eight displayed references. Select a relationship to see the guest’s original source location. Moving nodes changes only the current view.

The Web Speech API can process speech remotely. Baithak uses on-device recognition when the chosen language is already installed. The waveform reads microphone levels locally. Recognition resumes after normal browser pauses until stopped. Speech service errors can interrupt it.

Drafts and authentication use sessionStorage. Reloading keeps the current tab's draft. Signing out clears it. The app no longer retrieves account drafts. Configure NEXT_PUBLIC_COGNITO_ISSUER and NEXT_PUBLIC_COGNITO_CLIENT for invitation-based sign-in. Without Cognito the local development app skips login. Deploy the updated API authorizer with the web client so it accepts Cognito SRP access tokens. Keep NEXT_PUBLIC_SOLVER_URL and NEXT_PUBLIC_INGESTION_URL on the same HTTPS origin when using Cognito.

The separate manual `/planner` screen previews supported imports through the Python service (`NEXT_PUBLIC_SOLVER_URL`, default `http://localhost:5000`), then supports table and chair setup, mandatory rules, solve and review, simple interest scoring, a neighbor swap audit, attendance and a staff CSV. Natural-language text remains unresolved until a planner translates or explicitly reviews it. Optional Bedrock suggestions require model configuration and human review. Plans do not yet sync across devices. See the root README and implementation status for scope.
