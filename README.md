# ShaadiBaithak

ShaadiBaithak is a wedding seating planner. Open **Events** to manage drafts, **Assistant** for typed or dictated requests, **Review** to approve changes, and **Print** for venue documents. The planner keeps the last approved chart available while you edit the next revision.

## Run locally

Requires Node.js 22.13+ and Python 3.10+. File uploads also use Floci S3 at `http://127.0.0.1:4566` with the `baithak-documents-local` bucket. See `apps/api/README.md` for setup. The examples, pasted lists and seating solver can run without Floci or cloud credentials.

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

Open http://localhost:3000/planner and choose **Practice wedding**. Select **Confirm three guests** and **Find repair**, or open Assistant and send “A family of three just confirmed. Fix the arrangement with minimum changes.” Review Neha’s move before approving. Rejecting the proposal keeps all three confirmations. **Practice dinner** has two guests called Raj and a four-chair row for checking neighbour swaps.

Open http://localhost:3000/plan to start in Assistant. Upload a guest list of up to 5,000 people and 25 MiB or skip it. The chat supports up to 1,000 tables and 6,000 chairs including spare places. Chat asks about missing details and shows a 3D preview. Local events, checkpoints and pending proposals persist in IndexedDB. Clearing site data removes them. Use separate browser profiles on shared computers.

### Guest-list chat and seating maps

Try a text PDF with one name per line, or a table with headings such as the following. CSV, pipe-delimited and aligned columns are supported in text PDFs. Scanned pages need OCR before upload. Check the extracted counts before seating guests. A missing RSVP is pending.

```text
Name,Family,RSVP,Wheelchair,Warm
Asha Sen,Sen,confirmed,no,no
Dev Sen,Sen,pending,yes,no
Raj Rao,Rao,confirmed,no,no
Diya Rao,Rao,confirmed,no,no
```

1. Select **View knowledge graph** beside the uploaded file. Search by name, family or guest reference. Select a node or connecting line to inspect its relationships. Drag to reposition nodes, pan the background or zoom with the wheel or buttons.
2. Ask “Who is pending in the Sen family?” Choose **Show in graph** to see the matching nodes with gold rings. Change the filter to **All guests** to see surrounding guests. Expand the references for the source page and nonblank line. The guest reference `@2` uses the order of imported guests, independent of headers and page breaks.
3. Choose **Plan seating** and **Include pending**. Try “2 per table, no heaters or fans” and “Wheelchair space at table 1”.
4. The completed map opens in a dialog. Return to chat, ask “Who is at table 1?” or “Move Raj Rao to table 2”, and reopen the latest map from its message.

The importer writes a compact graph of guests, families, RSVP groups and seating needs to the document bucket. Chat traverses these links for questions and retrieves relevant guests for complex edits. List questions, common instructions and scope checks run without an AI model. A server-side filter redirects unrelated messages such as maths questions before inference. It is a heuristic and can miss disguised requests or reject unusual phrasing.

For more complex language, configure the solver process with `GEMINI_MODEL_ID` and `GEMINI_API_KEY`, or `BEDROCK_MODEL_ID` and access to that model. Keep credentials out of the web build. The hosted interpretation worker uses its configured provider and fallback. No model is trained on user messages by this code.

`python -m pytest services/solver/tests -q` runs the solver tests. Set `RUN_LOCAL_INTEGRATION=1` in PowerShell before the command to exercise the running local services and Floci. See `apps/api/README.md` and `apps/web/README.md` for the other tests and configuration.

## Verification and deployment

With the web app on localhost port 3000 and solver on port 5000, run `npm.cmd run test:wedding` in a separate terminal. Set `CHROME_PATH` if Chrome or Chromium is installed elsewhere. The test uses a fresh browser context and fictional guests. See [implementation status](IMPLEMENTATION_STATUS.md) for coverage and [hosted setup](infrastructure/README.md) for shared accounts and optional integrations.
