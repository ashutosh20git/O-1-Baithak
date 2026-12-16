# ShaadiBaithak implementation and acceptance record

The working reference is the desktop specification `ShaadiBaithak.md`. The checks below cover the product workflows in sections 1–8. Roadmap ideas are tracked separately. Run the production web app and solver on their default ports, then run `npm.cmd run test:wedding` for a fresh Chrome session with fictional guests.

## Browser acceptance on 16 December 2026

| Area | Observed result |
| --- | --- |
| Events and recovery | Duplicated the dinner, deleted a table in the copy, reloaded and reopened both events, restored a named checkpoint, then undid and redid that restore. |
| Guests | The two guests named Raj prompted a choice. A typed family name selected the correct person. Marking Neha present and then absent changed the count from zero to one and back while preserving her chair. |
| Venue | Assigned six ordinary and two wheelchair users to eight distinct chairs, including exactly two accessible places. Moving the table changed the measured band distance. A ninth confirmation led to a shortage while the eight-person approval remained available. |
| Rules | A five-person together request at four-seat tables was rejected with the group size and largest table capacity. The ledger stayed unchanged. |
| Social and neighbours | Matched all 40 topic cards and supporting guest IDs to the print model. Opened and rejected a legal swap from the dinner row audit. |
| Repair | Confirmed a family of three through chat. Reloaded the saved proposal, rejected it and verified 400 confirmations, three waiting and 397 approved seats. A pin in a second tab invalidated the older decision. Retrying with eight pins at Table 8 produced a two-place capacity explanation. |
| Assistant | Reviewed resolved instructions and Neha’s assignment explanation. Answered an organizer question and checked the recorded reply. Checked all twelve workspace tabs for horizontal overflow at 390 px. |
| Handoff | Verified 120 Jain and 280 vegetarian meals and the approved revision. Compared a failed heater with a confirmed spare. Approved the zero-move alternative, finalized and rendered the kitchen and staff sections in a PDF through Chromium. |

### Recorded repair

After releasing Neha’s pin, the practice solver reported **optimal** in **0.622 seconds** on one local run. All 400 guests held distinct chairs, all seven original pins remained and validation reported zero mandatory issues. Neha moved from Table 8 to Table 12. The family filled Table 8, including the warm wheelchair space at chair 9. The sole eligible table had two vacancies and needed three, proving a lower bound of one continuing table move. The solution changed only that one continuing chair.

The sample had 100% interest coverage and a social score of 0.3317. Runtime varies by machine. The proof covers table and chair movement. The seeded preference search ranks placement and family fit, then social score, then directed neighbour utility. It offers no global preference optimum guarantee.

## Other verification and boundaries

- Run `npm.cmd test` for the local suites. With Floci, the document API and solver running, set `RUN_FLOCI_TESTS`, `RUN_LIVE_HTTP` and `RUN_LOCAL_INTEGRATION` to `1` for the additional integration cases.
- Automated checks cover the 48 command schemas, typed inputs, solver constraints, ranking, social evidence, import formats, GraphRAG, sharing permissions, stale writes and notification tickets. The action catalogue works without a browser agent. Live WebMCP interoperability requires a supporting browser and client.
- Hosted collaboration, Cognito accounts, provider-backed model calls and Qloo queries require a configured environment. The shared storage and external lookup tests use controlled fixtures. A local build or template check does not establish a production deployment.
- The live winter comparison uses planner-confirmed heater and indoor-table options. Venue warnings use geometry and planner-supplied conditions. Real heating coverage and physical accessibility require venue confirmation.
- The roadmap’s guest self-service RSVP link, familiarity matching for travellers and automatic venue-resource selection remain separate extensions.
