# Contributing to Athena 🦉

Thank you for your interest in contributing to Athena! We welcome all contributions, whether it's fixing a bug, adding a new feature, or improving documentation.

## 🚀 Getting Started

Before you start, please ensure you have read the [README.md](README.md) for installation and setup instructions. Run `pnpm build` once after `pnpm install` (and again after changing `packages/*`) — the apps consume the workspace packages from their `dist/` output.

### Prerequisites

- **Node.js**: v22.22.2+, v24.15+ or v26+ (CI and the Docker image run on 26)
- **pnpm**: v12
- **GitHub CLI**: (Optional, but recommended)

## 🛠️ Development Workflow

1.  **Select an Issue**: Choose an existing issue or create a new one to discuss your proposed changes.
2.  **Create a Branch**: Create a new branch for your work.

```bash
git checkout -b feat/your-feature-name
```

3.  **Implement Changes**: Follow our [Coding Standards](#-coding-standards).
4.  **Add Tests**: Ensure your changes are covered by [E2E tests](#-testing-policy).
5.  **Update the Changelog**: Describe notable changes in the [changelog](#changelog).
6.  **Submit a PR**: Create a Pull Request with a clear description and link to any relevant issues.

## 🎨 Coding Standards

To maintain high code quality and consistency, we follow these guidelines:

### React Components

- **Composable**: Build small, reusable, and single-purpose components. Favor composition over large, complex components.
- **Functional Components**: Use functional components with React Hooks.
- **Styling**: We use **Tailwind CSS**. Follow the established design tokens and utility classes.
- **Accessibility**: Ensure all components are accessible (semantic HTML, ARIA labels, keyboard navigation).
- **I18n**: Never hardcode strings. Use the translation system (i18next). Support both **English (en)** and **German (de)**.

### TypeScript

- **Static Typing**: Use TypeScript for all files. Avoid `any` where possible.
- **Type Safety**: Leverage tRPC for end-to-end type safety between the frontend and backend.
- **Interfaces/Types**: Define clear interfaces or types for component props and data models.

### Code Style

- **Formatting**: Use Prettier for consistent code formatting. Execute `pnpm format` before committing your changes.
- **Linting**: Use ESLint for code quality and potential issues. Execute `pnpm lint` before committing your changes.

## 🧪 Testing Policy

Testing is essential for maintaining a stable application.

### Playwright E2E Tests

- **New Features**: Every new feature **must** be accompanied by Playwright E2E tests.
- **Changed Features**: Update or adopt existing E2E tests if your changes affect existing functionality.
- **Location**: Store E2E tests in `apps/web/tests/`.
- **Naming**: Use the `.spec.ts` suffix (e.g., `my-feature.spec.ts`).
- **Running Tests**:
  ```bash
  pnpm --filter web test:e2e
  ```

### Unit & Integration Tests

- While E2E tests are our primary focus for user journeys, unit tests for complex logic are highly encouraged.
- Location: Co-locate test files with their source files (e.g., `Component.test.tsx` next to `Component.tsx`).

### Docker Image Build

On every pull request, the CI `docker-build` job builds the production Docker
image, starts it and runs a smoke test. If you change the `Dockerfile`, base
image, or a native dependency (e.g. `better-sqlite3`), do the same locally
before pushing:

```bash
pnpm docker:build
scripts/docker-smoke-test.sh athena:local
```

### Very New Dependency Versions

As protection against compromised releases, pnpm rejects versions that are less
than one day old. An urgent security update can therefore fail in CI with
`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`. Re-run CI when the version is old enough.
If the fix cannot wait, check the release and add the exact version (e.g.
`minimatch@11.0.31`) to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. Remove
the entry later.

## 🔢 Versioning Policy

Athena follows [Semantic Versioning 2.0.0](https://semver.org/). Version numbers are structured as `MAJOR.MINOR.PATCH`:

- **MAJOR**: Incompatible API changes or breaking features.
- **MINOR**: Adding functionality in a backwards-compatible manner (e.g., new features).
- **PATCH**: Backwards-compatible bug fixes.

A change is breaking if someone who runs Athena has to act on an update, or if a client of the API stops working. This includes the environment variables, the `/data` volume, the port and the format of `intros.json`. Correcting behaviour that was a bug is not breaking.

The git tag of a release (e.g., `v1.2.3`) is the only source of the version. Every `package.json` in this repository stays at `0.0.0`; do not update it for a release.

### Changelog

[CHANGELOG.md](CHANGELOG.md) describes each version for the people who use or run
Athena. Every PR with a change that they notice adds an entry below
`## [Unreleased]`, under a [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
heading (`### Added`, `### Changed`, `### Fixed`, ...). Mark breaking changes with
"(breaking)". Refactorings, tests and CI changes need no entry.

### Making a Release

1.  Choose the version from the entries below `## [Unreleased]` and the commits
    since the last tag: a breaking change is major, `feat` is minor, anything
    else is patch.

```bash
git fetch origin --tags
git log --oneline "$(git describe --tags --abbrev=0 origin/main)..origin/main"
```

2.  Open a PR `chore(release): X.Y.Z` that changes only `CHANGELOG.md`: move the
    entries to a new heading `## [X.Y.Z] - YYYY-MM-DD`, add missing ones, and
    update the links at the end of the file. This prints the release notes:

```bash
scripts/release-notes.sh vX.Y.Z
```

3.  Merge the PR and check that CI passed for its merge commit on `main`:

```bash
git fetch origin
gh run list --workflow ci.yml --branch main --commit <full SHA of the merge commit>
```

4.  Tag that commit and push the tag:

```bash
git tag vX.Y.Z <merge commit>
git push origin vX.Y.Z
```

5.  Check that the deploy workflow passed. It publishes the Docker image to GHCR
    and then creates the GitHub release with the notes from the changelog and a
    list of the merged PRs.

Only tag a commit that is on `main`: the deploy workflow stops if the changelog has
no notes for the tag. It then waits for the CI run of that commit on `main` and
stops if there is none or if it fails. It also runs the smoke test before it pushes
the image. If CI was fixed by a re-run, re-run the deploy workflow too. GitHub runs
the `deploy.yml` of the tagged commit, so a tag on a commit without these checks
skips them.

## 📜 Git Commit Guidelines

We follow the **Conventional Commits** specification. Your commit messages should be structured as follows:

`<type>[optional scope]: <description>`

**Types:**

- `feat`: A new feature
- `fix`: A bug fix
- `docs`: Documentation changes
- `style`: Formatting, missing semi-colons, etc.
- `refactor`: Refactoring production code
- `test`: Adding or refactoring tests
- `chore`: Maintenance tasks

**Example:**
`feat(web): add support for markdown in index cards`

## 📬 Pull Request Process

1.  **Branching**: Always develop on a feature branch.
2.  **Squash and Merge**: We typically squash and merge PRs to keep the main branch history clean.
3.  **Review**: At least one maintainer should review and approve your PR before merging.
4.  **CI**: Ensure all CI checks (linting, building, tests) pass before requesting a review.

---

Thank you for contributing to make Athena better! 🦉
