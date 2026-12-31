# Athena

Athena is a self-hosted web application for organizing study material into index cards and practicing active recall.

You structure subjects into **Lectures**, **Chapters**, and **Questions**, then study them by reading through chapters, training with flashcards and targeted review rounds, listening via optional text-to-speech, or walking through chapters in an optional AI-assisted **Explorer** mode.

## Content Structure

Athena uses a three-level hierarchy:

1. **Lecture**: Top-level container for a subject (title and description). Lectures can be reordered on the overview page.
2. **Chapter**: An ordered group of questions inside a lecture. A chapter has no separate title — it is identified by its first question. Chapters can carry a free-text **Association** (category), be reordered within a lecture, or be moved to another lecture.
3. **Question** (index card): A question and an answer written in Markdown. Any question can be flagged with the owl (`🦉`) for later review.

## Features

### Study Modes

- **Learn**: Read a lecture chapter by chapter with all questions and rendered Markdown answers open at once. Supports in-lecture chapter search, keyboard navigation (`←` / `→`), and optional chapter-wide read-aloud with auto-play and auto-advance to the next chapter.
- **Train**: Active-recall flashcard sessions through a lecture in chapter order or **Randomized** (the shuffle order is seeded in the URL, so reloads, browser history, and shared links keep the same sequence). Flip cards with `Space` or a tap, mark cards to revisit, and track progress through the session.
- **Review**: Collects every flagged question of a lecture into a dedicated review round. A training session starts with the review whenever flagged cards exist and offers it again at the end. In Review, **Review again** puts the card at the end of the round, **Got it** moves on while keeping the flag, and **Mastered** removes the flag.
- **Explorer** *(optional, requires an OpenAI API key)*: Guided walkthrough of one chapter in three steps — **Discover** (a question outline, optionally with an author-approved intro and labelled illustration), **Exam knowledge** (structured answers straight from your cards, with optional per-question illustrations), and **Recall** (self-check that flags missed cards for Review). See [Explorer](#explorer).

### Authoring, Search, and Accessibility

- **Chapter editor**: Write answers in Markdown with a preview toggle. Changes are saved safely one write at a time, with unsaved-change warnings and conflict resolution if the same chapter was edited or deleted in another tab or device.
- **Global search**: Search chapters across all lectures from the header.
- **Read aloud** *(optional)*: Synthesize speech for individual questions in Train, whole chapters in Learn, and chapter intros in Explorer via Azure Cognitive Services or Google Cloud TTS (Chirp 3 HD).
- **Languages & theme**: Full English and German UI with automatic browser-language detection, plus light and dark themes.
- **Keyboard & mobile support**: Responsive layout for phones, tablets, and desktops, with keyboard shortcuts and screen-reader support.

## Running with Docker

Prebuilt container images are published to GitHub Container Registry for every release tag (see [Releases](https://github.com/esukram/athena/releases)):

```sh
docker run -d \
  --name athena \
  -p 127.0.0.1:4000:4000 \
  -v athena-data:/data \
  ghcr.io/esukram/athena:v1.1.1
```

Replace `v1.1.1` with the release tag you want to run. The container stores the SQLite database (`athena.db`) and any generated Explorer pictures (`explorer/`) in `/data`.

To build and verify the image locally from source:

```sh
pnpm docker:build
scripts/docker-smoke-test.sh athena:local
```

## Deployment and Security

Athena has no built-in login. Every API route is public, and the server listens on `0.0.0.0:4000`. Anyone who can reach it can read, change, and delete all lectures and — if text-to-speech or Explorer is configured — use those paid services.

- Always run Athena behind a reverse proxy that enforces authentication over HTTPS. The authentication check must cover every path, including `/api/`.
- Never publish port `4000` directly to a public interface, because that bypasses the proxy. Bind it to loopback (`-p 127.0.0.1:4000:4000`) or keep the container on an internal network shared only with the reverse proxy.
- Back up the entire data directory (`DB_PATH`, `/data` in Docker), not just `athena.db`, so generated Explorer pictures in `explorer/` are preserved alongside the database.

## Configuration

Athena runs out of the box with no environment variables set. Optional features are enabled when their variables are present. In local development (`pnpm dev`), `apps/server` also reads `.env` files without overwriting existing environment variables (precedence: shell environment > `apps/server/.env` > repository-root `.env`):

| Variable                         | Default               | Description                                                                                                                                      |
| :------------------------------- | :-------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_PATH`                        | Repo root (`/data` in Docker) | Directory holding `athena.db` and the `explorer/` pictures folder.                                                                       |
| `TTS_PROVIDER`                   | `azure`               | Text-to-speech backend: `azure` or `google`. If credentials for the selected provider are missing, speech controls stay hidden.                  |
| `SPEECH_KEY`                     | —                     | Azure Cognitive Services Speech subscription key (uses region `germanywestcentral`, voices `de-DE-KlarissaNeural` and `en-GB-RyanNeural`).       |
| `SPEECH_KEY_FILE`                | —                     | Path to a file containing the Azure Speech key (for example a Docker secret). Used when `SPEECH_KEY` is unset.                                   |
| `GOOGLE_APPLICATION_CREDENTIALS` | —                     | Path to a Google Cloud service account JSON file (when `TTS_PROVIDER=google`).                                                                   |
| `GOOGLE_TTS_VOICE`               | `*-Chirp3-HD-Kore`    | Optional Google Cloud TTS voice override (defaults to `de-DE-Chirp3-HD-Kore` for German and `en-GB-Chirp3-HD-Kore` for English).                 |
| `OPENAI_API_KEY`                 | —                     | OpenAI API key to enable [Explorer](#explorer).                                                                                                  |
| `OPENAI_API_KEY_FILE`            | —                     | Path to a file containing the OpenAI API key (for example a Docker secret). Used when `OPENAI_API_KEY` is unset.                                 |
| `EXPLORER_PICTURES_PER_DAY`      | `20`                  | Maximum number of Explorer pictures generated per UTC day. Does not apply to "Create missing pictures", where costs are confirmed explicitly.    |

## Explorer

Explorer is optional. Without a valid OpenAI API key it is hidden, and Athena works as before. At startup, the server log states whether Explorer is enabled and, if not, why.

To enable it, set `OPENAI_API_KEY` or `OPENAI_API_KEY_FILE`. At startup Athena looks up the two models it uses; this verifies the key at no cost. A restricted key needs these permissions:

| Permission in the OpenAI dashboard | Setting |
| :--------------------------------- | :------ |
| List models                        | Read    |
| Model capabilities → Responses     | Write   |
| Model capabilities → Images        | Request |

If OpenAI cannot be reached, Explorer stays available and only its AI background work pauses. Athena retries after about 30 seconds, backing off exponentially up to 15 minutes (or as long as OpenAI's `Retry-After` asks). Restart Athena after changing a key.

### AI Drafts

AI can draft a chapter's title and intro using only the cards of that chapter (the chapter's questions and answers are sent to OpenAI). Learners never see a draft until an author accepts it. Below each drafted sentence, Athena shows the card passage it rests on — or a warning if no matching passage is found. This verifies that a passage exists, not that the statement is correct.

A draft is written when an author requests one, and automatically ten minutes after the last content change to a chapter's questions or answers. Existing chapters are left alone until edited; flagging, sorting, moving, or changing an association does not trigger a draft.

Intros written elsewhere can be imported as drafts. Each still has to be accepted, and chapters that already have an intro or a draft are skipped:

```sh
docker cp intros.json athena:/tmp/intros.json
docker exec athena node dist/import-drafts.js /tmp/intros.json
```

`intros.json` contains a JSON array of `{ "chapterId", "title", "intro", "cards": [{ "question", "answer" }] }`. `cards` records the cards the intro was written for, so Athena can detect if they have changed since.

### Pictures

When an author accepts an intro for a chapter that has no picture yet, Athena looks for one:

1. AI first checks whether an accepted picture from another chapter already shows the topic (a healthy organ is not reused for a disease).
2. Otherwise, it describes a new illustration, has it painted, and proposes numbered labels. When a chapter compares two things, the picture shows both side by side.
3. An author reviews the picture, adjusts the labels if needed, and accepts it per chapter. Re-accepting an intro never starts another picture automatically.

Individual questions can also have their own picture. Below the intro editor, **Create picture** generates one for a single question, and **Create missing pictures** generates pictures for all eligible questions with answers in the chapter that do not have one yet. Before bulk generation starts, Athena displays the maximum estimated cost; AI skips questions where a picture would not help (such as overviews). Learners only see a question's picture beside its answer in the **Exam knowledge** step once an author has reviewed and accepted it.

OpenAI's safety filter sometimes rejects medical illustrations. Athena therefore requests the less strict moderation level. If a picture is still rejected, the server log records the stage and categories reported by OpenAI. Retrying asks for a different view of the topic, such as a tissue section instead of the whole body part.

Generated pictures are stored in the `explorer/` folder next to `athena.db` (inside `/data` in Docker).

### Costs

Athena caps background generation at 50 text drafts and 20 pictures per day (UTC). Set `EXPLORER_PICTURES_PER_DAY` to adjust the picture limit (it does not apply to **Create missing pictures**, where the author confirms the cost beforehand). As of December 2026, a text draft costs roughly 1 cent and a labelled picture roughly 8 cents (USD). Setting a monthly spend limit on your OpenAI key is recommended.

## Local Development

### Prerequisites

- **Node.js**: v22.22.2+, v24.15+, or v26+ (CI and the Docker image run on Node 26)
- **pnpm**: v12

### Setup

1. Clone the repository and enter the directory:

   ```sh
   git clone https://github.com/esukram/athena.git
   cd athena
   ```

2. Install dependencies:

   ```sh
   pnpm install
   ```

3. Build the workspace packages (`apps/*` import `@athena/api` and `@athena/domain` from their `dist/` output):

   ```sh
   pnpm build
   ```

4. Start the development servers:

   ```sh
   pnpm dev
   ```

   This runs the Fastify backend on `http://localhost:4000` and the Vite frontend dev server (default `http://localhost:5173`, proxying `/api` to port `4000`) in parallel via Turborepo.

### Common Commands

| Command              | Purpose                                                       |
| :------------------- | :------------------------------------------------------------ |
| `pnpm dev`           | Start web and server in watch mode                            |
| `pnpm build`         | Build all packages and apps                                   |
| `pnpm test`          | Run unit and integration tests (Vitest)                       |
| `pnpm test:e2e`      | Run end-to-end browser tests (Playwright)                     |
| `pnpm lint`          | Run ESLint across the monorepo                                |
| `pnpm format`        | Format source files with Prettier                             |
| `pnpm docker:build`  | Build the production Docker image (`athena:local`)            |

### Tech Stack

- **Monorepo**: pnpm workspaces + Turborepo, full-stack TypeScript
- **Frontend**: React, Vite, Tailwind CSS, React Router, TanStack Query, i18next
- **Backend**: Node.js, Fastify, tRPC, SQLite (`better-sqlite3`)
- **Testing**: Vitest (unit/integration) and Playwright (E2E)

See [ARCHITECTURE.md](ARCHITECTURE.md) for the layered architecture, bounded contexts, and domain glossary, and [CONTRIBUTING.md](CONTRIBUTING.md) for coding standards, testing requirements, and the release process.

## Changelog

Versions follow [Semantic Versioning](https://semver.org/). See [CHANGELOG.md](CHANGELOG.md) for what changed in each release.

## License

Distributed under the GNU Affero General Public License v3.0. See [LICENSE](LICENSE) for details.
