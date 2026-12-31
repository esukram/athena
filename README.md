# **Athena 🦉**

A customizable, structure-first application for mastering new topics through index-card style learning.

## **📖 About The Project**

**Athena** is designed to give learners control over their training material. Unlike rigid learning platforms, Athena allows users to build their own curriculum from the ground up. Whether you are learning a new language, studying for certifications, or onboarding employees, Athena provides the framework to organize complex topics into manageable, bite-sized "index cards."

### **Core Philosophy**

1. **Structure First:** Knowledge is easier to retain when it is organized hierarchically.
2. **Active Recall:** Using an index-card/flashcard interface to test knowledge rather than just passively reading it.
3. **User-Driven Content:** The user is the architect of their own learning path.

## **🗂️ Content Structure**

Athena uses a strict three-tier hierarchy to keep learning materials organized:

1. **Course / Lecture:** The top-level container for a specific subject (e.g., "Advanced Biology" or "Introduction to Python").
2. **Chapter:** Logical subdivisions within a Course to group related concepts (e.g., "Cell Structures" or "List Comprehensions").
3. **Index Card:** The atomic unit of learning. A Question & Answer combination used for study and evaluation.

## **✨ Key Features**

- **Topic Management:** Create high-level subjects and drill down into specific sub-topics.
- **Index-Card Interface:**
  - Front/Back card design for questions and answers.
  - Support for rich text, code snippets, and images.
- **Voice Interaction & Evaluation:** The app reads questions aloud, allows users to respond via voice, and provides AI-driven evaluation on correctness and feedback.
  - Pluggable TTS backend selected via the `TTS_PROVIDER` env var — currently Azure Cognitive Services (SSML-driven) and Google Cloud TTS (Chirp3-HD with `[pause]` markup), with multi-voice support across English and German.
- **Training Mode:** Chapters in order or shuffled, plus a review that collects every flagged question of a lecture in one place.
- **Explorer:** A guided way through one chapter: discover it, read the exam knowledge, recall it. Needs an OpenAI API key (see [Explorer](#-explorer)).
- **Progress Tracking:** Visual indicators of mastery for each topic.
- **Localization:** Full UI in English and German, with browser-language auto-detection.
- **Global Search:** Search chapters across all courses from anywhere in the app.
- **Chapter Organization:** Tag chapters with associations (categories) and move chapters between courses.

## **🛠️ Tech Stack**

- **Language:** TypeScript (Full Stack)
- **Frontend:** React.js
- **Design System:** Tailwind CSS
- **Backend:** Node.js
- **API:** tRPC and Fastify
- **Database:** SQLite
- **Testing:** vitest

See [ARCHITECTURE.md](ARCHITECTURE.md) for more information on the architecture of the application.

## **🚀 Getting Started**

### **Prerequisites**

- Node.js (v22.22.2+, v24.15+ or v26+; CI and the Docker image run on 26)
- pnpm (v12)

### **Installation**

1. Clone the repository:

   ```
   git clone https://github.com/esukram/athena.git
   ```

2. Navigate to the project directory:  
   cd athena

3. Install dependencies:
   pnpm install

4. Build the workspace packages (`apps/*` import `@athena/api` and `@athena/domain` from their `dist/` output):
   pnpm build

5. Start the development server:
   pnpm dev

## **🔒 Deployment**

Athena has no built-in login. Every API route is public, and the server listens on `0.0.0.0:4000`. Anyone who can reach it can read, change, and delete all lectures and, if a text-to-speech provider is configured, use that paid service. Always run Athena behind a reverse proxy that requires a login, over HTTPS. The login must cover every path, including `/api/`.

Never publish port `4000` directly, because that bypasses the proxy and its login. With Docker, bind it to loopback (`-p 127.0.0.1:4000:4000`) or keep it on an internal container network that the proxy shares.

## **🧭 Explorer**

Explorer is optional. Without a valid OpenAI API key it is not shown, and Athena works as before. The server log says at startup whether Explorer is on, and if not, why.

- `OPENAI_API_KEY`: the key, or
- `OPENAI_API_KEY_FILE`: path to a file with the key, for example a Docker secret.

At startup Athena looks up the two models it uses. This checks the key and costs nothing. A restricted key needs these permissions:

| Permission in the OpenAI dashboard | Setting |
| :--------------------------------- | :------ |
| List models                        | Read    |
| Model capabilities → Responses     | Write   |
| Model capabilities → Images        | Request |

If OpenAI cannot be reached, Explorer still works, only its AI pauses. Athena checks again after about 30 seconds, then waits twice as long each time, up to 15 minutes, or as long as OpenAI asks. After changing a key, restart Athena.

### AI drafts

AI can write a draft of a chapter's intro from the cards of that chapter, and nothing else. For this, Athena sends the questions and answers of the chapter to OpenAI. Learners see a draft only after someone has accepted it. Below each sentence stands the passage on the cards it rests on, or a warning if there is none. This shows that the passage exists, not that the sentence is right.

A draft is written when an author asks for one, and automatically ten minutes after the last change to the questions or answers of a chapter. Existing chapters are left alone until someone edits them. Marking, sorting, moving or tagging does not count as a change.

Intros written elsewhere can be loaded as drafts. Each still has to be accepted, and a chapter that already has an intro or a draft is skipped:

```sh
docker cp intros.json athena:/tmp/intros.json
docker exec athena node dist/import-drafts.js /tmp/intros.json
```

`intros.json` holds a list of `{ "chapterId", "title", "intro", "cards": [{ "question", "answer" }] }`. `cards` are the cards the intro was written for, so that Athena can say if they have changed since.

### Pictures

When someone accepts an intro and the chapter has no picture yet, Athena looks for one. AI first checks whether an accepted picture of another chapter already shows this topic; a healthy organ is not enough for a disease. If not, it describes a new one, has it painted and labels it. Where a chapter compares two things, the picture shows both side by side. Someone then corrects the labels and accepts the picture, for each chapter separately. Accepting an intro again never starts another picture; a new one takes a click.

One picture cannot show every disease of a long chapter. So each question can have its own, too: below the intro, "Create picture" starts one from that question alone. Once accepted, it stands beside the answer in the exam knowledge step. "Create missing pictures" starts them for all questions of the chapter that have none. It first shows what that costs at most; AI skips questions where a picture would not help, such as overviews.

OpenAI's safety filter sometimes rejects a medical picture. Athena therefore asks for the less strict filter. If a picture is still rejected, the server log says at which stage and for which categories, as far as OpenAI tells. If you try again, Athena describes a different view of the topic, such as a piece of tissue instead of the body part.

Pictures are stored in the `explorer` folder next to the database, in Docker on the `/data` volume. Back up the whole folder, not only `athena.db`.

### Costs

Athena drafts at most 50 texts and paints at most 20 pictures a day (UTC). `EXPLORER_PICTURES_PER_DAY` sets another limit for pictures. It does not apply to "Create missing pictures", where the author confirms the costs. In December 2026, a text cost about 1 cent and a picture with its labels about 8 cents (USD). Also set a monthly limit for the key at OpenAI.

## **📝 Changelog**

The versions follow [Semantic Versioning](https://semver.org/). [CHANGELOG.md](CHANGELOG.md) describes what changed in each one.

## **📄 License**

Distributed under the GNU Affero General Public License v3.0. See [LICENSE](LICENSE) for more information.
