---
paths:
    - "apps/web/app/**"
    - "apps/web/lib/**"
    - "apps/web/server/**"
    - "apps/web/components/**"
---

# Server and client HTTP

Patterns 1, 2, 6, 7 and 9 of `AGENTS.md` are visible in every route and are not repeated here.

- A route that accepts a large or untrusted body reads it through `readJsonBody(request, maxBytes)` (`apps/web/lib/api-utils.ts`) before Zod parsing.
