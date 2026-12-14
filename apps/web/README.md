# Baithak landing page

Next.js landing page using the supplied wedding portrait, an animated Three.js image surface, and a fire overlay. The illustration responds to the pointer, while fabric, flame and light move continuously. This animates the still artwork procedurally; it is not a generated video. Motion respects the operating system's reduced-motion preference, and the portrait remains visible when WebGL is unavailable. The primary action opens the guest-list upload and seating-needs screen.

```powershell
cd apps/web
npm.cmd install
npm.cmd run dev
```

Open http://localhost:3000. English is the default. `config/i18n.json` also lists the 22 scheduled Indian languages. English and Hindi copy are complete; the other locales currently translate the hero heading and primary action and visibly fall back to English elsewhere. Translations should be reviewed by native speakers before release. The configuration does not cover every language spoken in India.

The `/plan` screen uploads documents to `NEXT_PUBLIC_INGESTION_URL` (default `http://localhost:4000/api/documents`). You can type or dictate before uploading. Select Save requirements or Continue to seating planner. In the planner's Requirements tab, append saved instructions or dictate directly into the existing plan.

Start speaking uses the Web Speech API. The browser may process speech remotely. Baithak automatically uses on-device recognition if the browser already has the selected language installed. Otherwise it uses the browser?s online speech service. Baithak never asks users to install a language pack and never uploads microphone audio to its backend. When the online service reports a network error before receiving words, the app retries once in single-phrase mode. Check names and final words before saving.

The `/planner` screen previews supported imports through the Python service (`NEXT_PUBLIC_SOLVER_URL`, default `http://localhost:5000`), then supports table and chair setup, mandatory rules, solve and review, a 400-guest practice scenario, simple interest scoring, a neighbor swap audit, attendance and a staff CSV. Natural-language text remains unresolved until a planner translates or explicitly reviews it. Optional Bedrock suggestions require model configuration and human review. Plans do not yet sync across devices. See the root README and implementation status for scope.
