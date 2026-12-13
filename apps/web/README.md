# Baithak landing page

Next.js landing page using the supplied wedding portrait, an animated Three.js image surface, and a fire overlay. The illustration responds to the pointer, while fabric, flame and light move continuously. This animates the still artwork procedurally; it is not a generated video. Motion respects the operating system's reduced-motion preference, and the portrait remains visible when WebGL is unavailable. The primary action opens the guest-list upload and seating-needs screen.

```powershell
cd apps/web
npm.cmd install
npm.cmd run dev
```

Open http://localhost:3000. English is the default. `config/i18n.json` also lists the 22 scheduled Indian languages. English and Hindi copy are complete; the other locales currently translate the hero heading and primary action and visibly fall back to English elsewhere. Translations should be reviewed by native speakers before release. The configuration does not cover every language spoken in India.

The `/plan` screen uploads a document to `NEXT_PUBLIC_INGESTION_URL` (default `http://localhost:4000/api/documents`); set this variable at build time when using a deployed API. It then lets the planner type or dictate editable requirements. Voice uses the browser's Web Speech API, not Floci or AWS Transcribe; browser support and available recognition languages vary, and the browser may send audio to a remote speech service. Text is saved only when the user selects Save, in the browser's local storage.

The `/planner` screen previews supported imports through the Python service (`NEXT_PUBLIC_SOLVER_URL`, default `http://localhost:5000`), then supports table and chair setup, mandatory rules, solve and review, a 400-guest practice scenario, simple interest scoring, a neighbor swap audit, attendance and a staff CSV. Natural-language text remains unresolved until a planner translates or explicitly reviews it. Optional Bedrock suggestions require model configuration and human review. Plans do not yet sync across devices. See the root README and implementation status for scope.
