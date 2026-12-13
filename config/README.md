# Application configuration

`app.json` is the first-pass product model for ShaadiBaithak. It defines proposed domain entities, field metadata, relationships, invariants, routes, views, controls, action policies and workflow behavior across the full specification. It contains no wedding data, credentials, deployment identifiers or implementation code.

The file is a declarative design contract, not JSON Schema and not an implemented application. `type`, `required`, `enum`, `entity`, `items`, `derived` and the numeric bounds are metadata that future application code must interpret and enforce. IDs reference records within the appropriate event, plan and revision. Revision-scoped records are snapshots, so a draft can change while an approved revision remains available.

Unknown chair suitability is distinct from confirmed unsuitable and must not satisfy a mandatory need. The configuration also distinguishes confirmed RSVP from day-of attendance and a solver's feasible result from a proven optimum. UI visibility rules do not replace server-side authorization or validation.

The routes and model are proposed contracts and may evolve as the app is implemented. The original specification is `C:\Users\ad417\Desktop\ShaadiBaithak.md`.

`rbac.json` is a retained design for potential future shared planning; it is not active. Authentication and shared access are not currently implemented. Do not treat the role configuration as protecting data or use it to enable a shared deployment without a separate access-control design.
