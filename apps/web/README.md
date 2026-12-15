# Baithak landing page

Next.js landing page using the supplied wedding portrait, an animated Three.js image surface, and a fire overlay. The illustration responds to the pointer, while fabric, flame and light move continuously. This animates the still artwork procedurally; it is not a generated video. Motion respects the operating system's reduced-motion preference, and the portrait remains visible when WebGL is unavailable. The primary action opens the guest-list upload and seating-needs screen.

```powershell
cd apps/web
npm.cmd install
npm.cmd run dev
```

Open http://localhost:3000. English is the default. `config/i18n.json` also lists the 22 scheduled Indian languages. English and Hindi copy are complete; the other locales currently translate the hero heading and primary action and visibly fall back to English elsewhere. Translations should be reviewed by native speakers before release. The configuration does not cover every language spoken in India.

The `/plan` screen uploads documents to `NEXT_PUBLIC_INGESTION_URL` (default `http://localhost:4000/api/documents`). You can type or dictate before uploading. Use the microphone to dictate and stop to edit. The up arrow sends a message in the current chat. Chat keeps the latest extracted fields and sends them with up to twelve recent turns and, when attached, guest names and families to the configured model. Uploaded RSVP status and seating flags stay with the app when interpreting text. The application validates the reply and asks about missing fields before calling the seating solver for named guests. Any additional places are anonymous. Free-text chat requires the Python service and a configured model. Deploy the interpretation API and worker together before publishing the web build.

The interactive 3D preview uses round tables of equal capacity. It marks heated tables, fans and wheelchair positions. Heater coverage applies to the chairs at the indicated tables. Fans are visual markers. The grid and room proportions are schematic. The preview can be revised in chat or exported as CSV. Browsers without WebGL get a selectable table map instead.

The attachment removal button detaches the file from this draft. Uploaded objects remain in storage.

The Web Speech API can process speech remotely. Baithak uses on-device recognition when the chosen language is already installed. The waveform reads microphone levels locally. Recognition resumes after normal browser pauses until stopped. Speech service errors can interrupt it.

Drafts and authentication use sessionStorage. Reloading keeps the current tab's draft. Signing out clears it. The app no longer retrieves account drafts. Configure NEXT_PUBLIC_COGNITO_ISSUER and NEXT_PUBLIC_COGNITO_CLIENT for invitation-based sign-in. Without Cognito the local development app skips login. Deploy the updated API authorizer with the web client so it accepts Cognito SRP access tokens. Keep NEXT_PUBLIC_SOLVER_URL and NEXT_PUBLIC_INGESTION_URL on the same HTTPS origin when using Cognito.

The separate manual `/planner` screen previews supported imports through the Python service (`NEXT_PUBLIC_SOLVER_URL`, default `http://localhost:5000`), then supports table and chair setup, mandatory rules, solve and review, simple interest scoring, a neighbor swap audit, attendance and a staff CSV. Natural-language text remains unresolved until a planner translates or explicitly reviews it. Optional Bedrock suggestions require model configuration and human review. Plans do not yet sync across devices. See the root README and implementation status for scope.
