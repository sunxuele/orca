# Never steal focus

- Run tests and agent-launched apps in the background with `ORCA_BACKGROUND_LAUNCH=1`. Never show, focus, reveal, or activate desktop windows (`show()`, `showInactive()`, `bringToFront()`, `app.focus()`, OS activation); use CDP screenshots of hidden renderers. Keep native-focus/visible-window tests off the desktop (isolated display or CI); rebuild modified launch-policy code before running an app (stale build wrappers are unsafe).
- Rendered Orca UI/E2E checks: `$electron` skill + Playwright CDP, never computer-use, with explicit, reproducible viewport and state. Presentational components: `pnpm fixtures:shot <id>` without Electron ([fixtures](docs/agents-md-refs/component-fixtures.md)); screenshots/GIFs only from dev build with seeded data/fixtures/mockups, never real data.

# Checks

- Gate: `pnpm check:changed` (format, lint, typecheck, affected tests); run once when done; never `--no-verify`.
- While iterating, run only touched files: `pnpm test <file.test.ts> --maxWorkers=2`, `pnpm tc:node|tc:web|tc:cli`, `pnpm exec oxlint <files>`, `pnpm exec oxfmt --write <files>`. Transitive tests and full suite: CI ([details](.github/CONTRIBUTING.md#targeting-local-tests)).

# Repo Rules

- **Tests are the exception.** Prove changes by running them (app via CDP screenshot, CLI, script), not committing tests. Commit one only for costly silent regressions (parsers/codecs/round-trips, security boundaries, persistence/migrations/data loss, concurrency/state-machine invariants, cross-platform paths) with real code, minimal mocks, hardcoded expectations, fail-if-reverted, and one invariant (see [anti-patterns](./docs/agents-md-refs/test-antipatterns.md)). Never test UI behavior, wiring/IPC glue, mock calls, copy, constants, or timing; critical user flows go in `tests/e2e/golden-journeys`, not unit tests. Delete low-value tests you touch instead of updating them. Perf contracts: `*.performance.test.*` only ([rules](./docs/agents-md-refs/test-antipatterns.md#perf-contracts)).

# Design System

All UI work must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md); use tokens in `src/renderer/src/assets/main.css` (canonical) and shadcn primitives in `src/renderer/src/components/ui/`; don't invent new color values, font sizes, or shadow tiers when a documented one covers the role.

# Code Style

- Comments only when code does not describe; concise, one line if possible, why not how.

# First Class Citizens

On every change, consider cross-platform (mac/linux/windows), remote hosts (local + remote), mobile, and folder workspaces (not every workspace is a git worktree). Before changing platform-specific code, processes, shells, shortcuts, paths, or native modules, read [`docs/agents-md-refs/cross-platform-support.md`](./docs/agents-md-refs/cross-platform-support.md); guard platform behavior at runtime with platform-aware shortcuts, paths, and existing process wrappers.

# Footguns

## Git / GitHub

Before changing `git`, `gh`, source-control, or review behavior, read [`docs/agents-md-refs/git-workflow.md`](./docs/agents-md-refs/git-workflow.md).
