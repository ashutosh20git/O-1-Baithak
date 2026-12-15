# ShaadiBaithak

A wedding seating work in progress. The current local flow can store a guest list in Floci S3, preview supported extracted rows, collect typed or dictated requirements, set chair suitability and mandatory rules, generate seating, review a late-RSVP repair, and approve a revision.

## Run locally

Requires Node.js 22.13+, Python 3.10+, AWS CLI, and Floci S3 at `http://127.0.0.1:4566`. The existing `baithak-documents-local` bucket is used for local documents. See `apps/api/README.md` if you need to create it.

Install once from the repository root.

```powershell
npm.cmd ci
python -m pip install -r services/solver/requirements.txt
if (!(Test-Path apps/api/.env)) { Copy-Item apps/api/.env.example apps/api/.env }
```

Run each command in a separate PowerShell terminal at the root.

```powershell
npm.cmd run start:api
npm.cmd run start:solver
npm.cmd run dev
```

Use `npm.cmd run dev:api` for API watch mode. Run `npm.cmd test` for all workspaces and Python tests. Run `npm.cmd run build` followed by `npm.cmd start` for a production frontend. The app directories also retain their own npm scripts.

Open http://localhost:3000/plan. Upload a guest list of up to 5,000 people and 25 MiB or skip it. The chat supports up to 1,000 tables and 6,000 chairs including spare places. Type or dictate seating needs and send them with the up arrow. Chat asks about missing details, then shows a 3D preview on the same page. Select a table, search for a guest, or send corrections. Download the seating CSV before ending the tab session.

For local free-text chat, configure the solver process with `GEMINI_MODEL_ID` and `GEMINI_API_KEY`, or `BEDROCK_MODEL_ID` and access to that model. Keep credentials out of the web build. The hosted interpretation worker uses its configured provider and fallback. No model is trained on user messages by this code.

`python -m pytest services/solver/tests -q` runs the solver tests. Set `RUN_LOCAL_INTEGRATION=1` in PowerShell before the command to exercise the running local services and Floci. See `apps/api/README.md` and `apps/web/README.md` for the other tests and configuration.

## Important scope

The complete 57-group blueprint is not yet implemented. In particular, the app does not yet provide full multi-event management, a scaled drag-and-drop venue editor, shared accounts, WebSocket updates, full AI agent actions, Qloo integration, social optimization during seating, all constraint types, heater-failure optimization, PDF printing, or complete revision history. The AWS template is a foundation, not a deployed or end-to-end cloud implementation. The current local app has no sign-in; the role configuration is inactive. See `IMPLEMENTATION_STATUS.md` for a detailed checklist.
