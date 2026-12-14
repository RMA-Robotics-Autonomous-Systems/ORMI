---
paths:
    - "Dockerfile*"
    - ".dockerignore"
    - ".github/**"
    - "apps/web/next.config.mjs"
    - "turbo.json"
    - "**/package.json"
    - "packages/utils/src/cli/**"
---

# Build, Docker image and CI

- The shipped image stage carries only Next's standalone output plus the Prisma CLI. Keep `output: "standalone"` with `outputFileTracingRoot` at the workspace root, and copy `.next/static` and `public/` explicitly (they are not traced).
- The image runs `bun apps/web/server.js`, never `node`: docs and the devlog API use `Bun.markdown.render` and return 500 under Node while `/` still works.
- Build needs Bun 1.4 or newer (older ones break the React Compiler babel plugin). The pin in root `package.json`, the Dockerfile and `ci.yml` is bumped together.
- `APP_VERSION` and `ORMI_DEV_PLUGINS` are in `turbo.json` `build.env`, or turbo replays a cached build with a stale value.
- `linux/arm64` is a production target (Jetson Orin robots); never drop it to speed up CI, and keep native per-platform builds with `:latest` written only by the `merge` job.
- A dev-only plugin (fabricated data) sets `"ormi_plugin_dev_only": true` in its `package.json`; gate at registry generation (`plugin-init --production`), not with a `NODE_ENV` check around hook registration, which still ships its chunks. Recorded real data ships.
