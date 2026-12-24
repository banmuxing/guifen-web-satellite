# Core Request Evidence Production Candidate

This branch publishes a production-scoped Core image from the production baseline without including the separate P5.5 evaluation runner changes from `core/main`.

- Production baseline: `7d74ce4eec38696a896ae0f37ebaecd7eb358207`
- Candidate source commit before release-workflow wiring: `0cb3085c16e343200cd178d92d9029fecea55dc6`
- Scope: principal-scoped request evidence endpoint, model invocation usage evidence, and read-only research execution evidence.
- Explicitly excluded: P5.5 evaluation runner, evaluation billing pipeline, isolated evaluation deployment templates, database migrations, and production configuration changes.
- Security properties: authenticated device read permission, principal-scoped request lookup, no-store response, no provider response ID or principal ID exposure, and billing reported unavailable when authenticated provider charges are not persisted.
- Validation: the candidate commit has a successful Core Service CI pull-request run; the image publish workflow repeats dependency audit, build, and test before pushing the image.

This document exists to trigger the branch-scoped image publishing workflow. It does not authorize or perform production deployment.
