# Site operations rules

These rules apply to agents changing or deploying OpenRoutes.

## Versioning and update notices

- Keep `package.json`'s `version`, `package-lock.json`'s root version fields, and `app.json`'s `expo.version` identical.
- Before every production deployment, increment the version using SemVer: patch for fixes, minor for backward-compatible features, and major for breaking changes.
- The web build generates `dist/version.json` from those version fields. Do not commit or hand-edit the generated file.
- Keep `version.json` out of the Service Worker precache. Settings checks it over the network and offers a force-refresh action when the deployed version is newer.
- If the version manifest or update button behavior changes, preserve network freshness for the manifest and keep the refresh flow from clearing offline map tile caches.

## Deployment

- Push production changes to `main`; GitHub Actions runs the TypeScript check and static web build before publishing GitHub Pages.
- Changes under `worker/` also trigger the Cloudflare Worker deployment workflow.
- After pushing, verify every applicable deployment workflow completed successfully before reporting the deployment as complete.
- Keep credentials and private keys in GitHub/Cloudflare secrets; never commit them to the repository.
