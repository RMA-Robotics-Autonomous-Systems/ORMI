---
paths:
    - "apps/web/app/**"
    - "apps/web/lib/**"
    - "apps/web/server/**"
    - "apps/web/components/**"
---

# Server and client HTTP patterns

Patterns 1, 2, 6, 7 and 9 of `AGENTS.md`, with examples.

### 1. API responses: `apiResponse`

All route responses go through `apiResponse(data, status = 200)` (`apps/web/lib/api-utils.ts`); `ok(data)` and `err(data | string, status = 400)` in the same file are thin aliases over it.

```typescript
return apiResponse({ error: "Not found" }, 404);

// Wrong: raw response constructors
return NextResponse.json({ error: "Not found" }, { status: 404 });
return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
```

### 2. Route validation: Zod on every mutating endpoint

POST/PUT/PATCH/DELETE routes parse the body with a Zod schema before using it. Schemas live in `apps/web/lib/validations/` or next to the route. GET routes validate query params only when relevant. A route that accepts a large or untrusted body reads it through `readJsonBody(request, maxBytes)` (`api-utils.ts`) first.

```typescript
const parsed = schema.safeParse(await request.json());
if (!parsed.success) return apiResponse({ error: parsed.error.flatten() }, 400);
```

### 6. Auth: `withAuth`

Every authenticated route is wrapped in `withAuth(handler)` (`apps/web/lib/with-auth.ts`), never an inline `getServerSession`. The handler receives `(request, session, context)`; `context` carries the dynamic route params.

```typescript
export const GET = withAuth(async (_req, session) => {
	const workspaces = await listWorkspaces(session.user.id);
	return apiResponse(workspaces);
});
```

### 7. Server data access: Prisma helpers

Prisma (`db` from `@/server/db`) is called only from `apps/web/lib/data/prisma-*.ts`; routes and components import the helper (for example `findOwnedWorkspace` from `@/lib/data/prisma-workspaces`). Type-only imports from `@prisma/client` are fine in components.

### 9. Client HTTP: domain API wrappers

Client code calls a domain wrapper over the shared `httpClient` (`apps/web/lib/http/client.ts`), never a raw `fetch()`. Wrappers return `ApiResult<T>`, which is `{ ok: true; data: T } | { ok: false; error: string; details?: unknown }`.

```typescript
// apps/web/lib/api/workspace-api.ts
export const workspaceApi = {
	async getAll(): Promise<ApiResult<Workspace[]>> {
		/* httpClient.get<Workspace[]>("/api/workspaces") */
	},
};
```

Test wrappers with Bun test and a mocked `httpClient`.
