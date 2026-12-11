---
paths:
    - "apps/web/app/**"
    - "apps/web/lib/**"
    - "apps/web/server/**"
    - "apps/web/components/**"
---

# Server and client HTTP patterns

Patterns 1, 2, 6, 7 and 9 of `AGENTS.md`, with examples.

### 1. API Responses — `apiResponse` helper

Use a single `apiResponse(data, status)` helper for all API responses.

```typescript
// apps/web/lib/api-utils.ts
export function apiResponse(data: unknown, status = 200) {
	return NextResponse.json(data, { status });
}
```

```typescript
// ✅ Correct
return apiResponse({ error: "Not found" }, 404);

// ❌ Wrong — never use raw response constructors
return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
return NextResponse.json({ error: "Not found" }, { status: 404 });
```

### 2. Route Validation — Zod on every mutating endpoint

All POST/PUT/PATCH/DELETE routes must parse the body with a Zod schema before processing.

```typescript
const schema = z.object({ name: z.string().min(1) });
const parsed = schema.safeParse(await request.json());
if (!parsed.success) return apiResponse({ error: parsed.error.flatten() }, 400);
```

```typescript
// ❌ Wrong — never trust the body without parsing
const body = await request.json();
await db.create({ name: body.name });
```

- GET routes validate query params only when relevant.
- Zod schemas live next to the route or in a shared `validations/` folder.

### 6. Auth Route Wrappers — `withAuth` higher-order handler

Use `withAuth(handler)` wrapper for all authenticated routes.

```typescript
// apps/web/lib/with-auth.ts
export function withAuth(
	handler: (req: Request, session: Session) => Promise<Response>,
) {
	return async (req: Request) => {
		const session = await getServerSession(authOptions);
		if (!session) return apiResponse({ error: "Unauthorized" }, 401);
		return handler(req, session);
	};
}
```

```typescript
// ❌ Wrong — never inline auth checks in route handlers
export async function POST(req: Request) {
	const session = await getServerSession(authOptions);
	if (!session) return apiResponse({ error: "Unauthorized" }, 401);
	// ...
}
```

### 7. Server-Side Data Access — Prisma helpers

All Prisma calls must go through dedicated helper files in `apps/web/lib/data/prisma-*.ts`. Do not call Prisma directly from route handlers or components.

```typescript
// ✅ Correct — call a server helper
import { findOwnedWorkspace } from "@/lib/data/prisma-workspaces";

// ❌ Wrong — never call prisma directly from a route
import { db } from "@/server/db";
const workspace = await db.workspace.findUnique({ where: { id } });
```

### 9. Client-Side HTTP Requests — Domain API wrappers

Use the shared HTTP client and domain-specific API wrappers for all client-side HTTP operations.

```typescript
// apps/web/lib/http/client.ts
export class HttpClient {
	async get<T>(url: string): Promise<ApiResult<T>> {
		/* ... */
	}
	async post<T>(url: string, data: unknown): Promise<ApiResult<T>> {
		/* ... */
	}
	// ... put, patch, delete
}

export type ApiResult<T> =
	{ ok: true; data: T } | { ok: false; error: string; details?: unknown };

// apps/web/lib/api/workspace-api.ts
export const workspaceApi = {
	async getAll() {
		return httpClient.get<Workspace[]>("/api/workspaces");
	},
	async create(title: string, userId: string) {
		/* ... */
	},
};
```

```typescript
// ❌ Wrong — never use raw fetch() on the client
const res = await fetch("/api/workspaces");
const data = await res.json();
```

- All API wrappers return `ApiResult<T>` for consistent error handling.
- Test API wrappers with Bun test using mocked `httpClient`.
- Route handlers remain independent; this pattern is for client-side code only.
