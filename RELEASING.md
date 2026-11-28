# Releasing Flakeprint

1. Update `CHANGELOG.md` with a `## [X.Y.Z] - YYYY-MM-DD` section.
2. Set `"version": "X.Y.Z"` in the root `package.json`, `packages/*/package.json`, `apps/web/package.json` and `backend/package.json`; also `DETECTOR_VERSION` in `packages/core/src/record.ts` and `SERVER_VERSION` in `packages/mcp/src/index.ts`.
3. Run `pnpm install && pnpm check`. The bundled `packages/action/dist/index.js` must be rebuilt and committed.
4. Commit, then tag and push:
   ```bash
   git tag -a vX.Y.Z -m "Flakeprint vX.Y.Z"
   git push origin main vX.Y.Z
   ```
5. The `release` workflow then:
   - re-runs every check;
   - verifies the committed bundle matches the source and the version matches the tag;
   - creates the GitHub release from the CHANGELOG section;
   - moves the major tag (`v0`, `v1`, …).

## Listing on GitHub Marketplace (later, manual)

Requirements already met in this repo:
- `action.yml` at the root with `name`, `description`, `author` and `branding`;
- a public repository;
- only one action in the repository.

Steps:
1. Accept the GitHub Marketplace Developer Agreement (owner account, one-time).
2. Open the release on GitHub → **Edit** → check **Publish this Action to the GitHub Marketplace**.
3. Pick the primary category *Continuous integration* and the secondary category *Testing*.
4. If the name `Flakeprint` is already taken on Marketplace, change `name:` in `action.yml` (e.g. `Flakeprint flaky test detector`) in a new release first. Marketplace names must be unique.
