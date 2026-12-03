# Notes for AI coding assistants

This file is for any assistant (Claude, GPT, Gemini, Copilot, …) working on
the repository. It is the hand-off point between sessions and between models:
read it first, and leave the project in a state the next one can pick up.

## Read first

1. [docs/PROGRESS.md](docs/PROGRESS.md) — status, known issues, what is next,
   decisions already made (do not re-litigate them without a reason).
2. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — components and contracts;
   [docs/AGENT_DESIGN.md](docs/AGENT_DESIGN.md) — the companion-agent plan.
3. [docs/CODING_STANDARD.md](docs/CODING_STANDARD.md) — all code follows it.

## Commands

| Task | Command |
| --- | --- |
| Install | `npm install` (repairs Electron's unzip on new Node versions) |
| Lint / fix layout | `npm run lint` / `npm run lint:fix` |
| Build renderer | `npm run build` |
| Unit tests (agent, moves) | `npm run test:unit` |
| Browser smoke test | `npm test` (set `PET_CHROMIUM=<chromium>` if Playwright's browser is missing) |
| Dance / leg checks | `PET_FIXTURES=<dir> PET_MOTION=<path in dir>.vmd npm test` |
| Electron test | `PET_HIDDEN=1 npm run test:electron` (keeps the window off screen) |
| Render poses to an image | `node test/shot.mjs out.png "model=/fixtures/<model>" "wave:1200,sit:1500" <fixtures dir>` |
| Live preview | `npm run web` → http://localhost:5177/ |
| CI (every pull request) | `.github/workflows/ci.yml`: lint, unit, browser smoke; Electron smoke under `xvfb-run` |

`models/` and `motions/` hold the user's local, git-ignored files. Use them
as fixtures (copy or clone them into a scratch folder), never commit or
upload them.

## Working agreement

- Keep `docs/PROGRESS.md` current in the same change: log what you did (with
  the date), move finished items, add issues and follow-ups you found, record
  decisions with their reason.
- Run `npm run lint` and `npm test` before saying work is done; report
  failures honestly. For animation changes, look at rendered frames, not only
  numbers.
- `npm run lint:fix` inserts empty JSDoc stubs for missing header comments;
  lint fails until each is replaced with a real comment.
- Prefer extending through the registries (moves, characters, avatar
  loaders) over special cases in the brain or the app.
- Do not commit or push unless the user asks.

Claude Code users also get project skills in `.claude/skills/`
(`coding-standard`, `verify-animation`); other assistants can read those
SKILL.md files as plain instructions.
