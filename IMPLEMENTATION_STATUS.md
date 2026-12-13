# Blueprint implementation status

This is a development checklist, not a claim that the full blueprint works. Only behaviors implemented and checked in code are marked complete; interface behavior still needs full browser acceptance testing.

- [ ] Event management: the planner currently has a single browser-local draft; multiple events, variants, backups and checkpoint history are outstanding.
- [ ] Guest management: manual entry, RSVP, attendance, meal, warmth and wheelchair fields exist. CSV/TSV/JSON/TXT, XLSX/XLSM, DOCX and text PDF extraction has a preview; legacy DOC/XLS extraction, full column mapping and robust malformed-row correction remain.
- [ ] Interactive venue designer: table and chair counts, per-chair suitability, a metre-scaled SVG room, draggable/keyboard-movable tables and venue objects, table overlap warnings and centre-to-DJ distance are available. Table shape editing, individual chair placement, full amenity geometry and enforceable proximity rules remain.
- [ ] Constraint management: together, apart, fixed table, exact chair pin, warmth and wheelchair rules are supported. Distribution, role, precedence and proximity constraints remain.
- [ ] Solver: initial table assignment is followed by chair matching; repairs use CP-SAT and only report a proven minimum when justified. The 400-person initial and late-family cases have automated tests. Preference optimization, chair-order optimization and broader benchmarks remain.
- [ ] AI assistant: optional Bedrock interpretation returns proposed supported rules for human review and rejects ambiguous first names. No model is configured by default; full agent actions, WebMCP, explanation tools and visual agent work remain.
- [ ] Social intelligence: planner-entered interest tags support evidence-based fit and unknown-data handling. Qloo profiles, seeded baseline, conversation cards and optimization based on social fit remain.
- [ ] Neighbor stability: directed preferences and a legal swap audit are available. Automated chair optimization and applying swaps remain.
- [ ] Live operations: confirmed status and present checkboxes and a reviewed late-RSVP repair exist. Replacement ranking, cascading review details, shared live coordination and WebSockets remain.
- [ ] Analytics and handoff: basic counts and approved-revision meal summaries and staff CSV exist. Conflict visualization, full analytics, print studio, PDF, place and escort cards remain.
- [ ] Winter venue-resource optimization: a planner-confirmed spare-heater comparison is available for one affected table. General physical-resource alternatives and joint venue optimization remain.
- [ ] AWS: an S3/API/Lambda template and reference-only Step Functions worker are defined; the cloud plan persistence/execution API, Amplify deployment, monitoring and end-to-end AWS validation remain.
- [ ] Access control: authentication was explicitly removed earlier in this session. The RBAC JSON is design-only and is not enforced. Shared access must not be treated as secure without a separate implementation.
