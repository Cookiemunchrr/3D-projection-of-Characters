# Contributing

Thanks for helping! The pet is small enough to read in an afternoon; start
with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Set up

```bash
npm install
```

```bash
npx playwright install chromium
```

```bash
npm run web
```

`npm run web` gives a browser preview with live rebuild; `npm start` runs the
real desktop app.

## Before you open a pull request

```bash
npm run check
```

That lints and runs the unit tests and the smoke tests. If you changed anything about MMD models
or motions, also run the dance checks against your own files (they are never
committed — see below):

```bash
PET_FIXTURES=/path/with/models-and-motions PET_MOTION="motions/Some/Some.vmd" npm test
```

and, for window / menu / IPC changes, `npm run test:electron`.

## Rules of the road

- Follow [docs/CODING_STANDARD.md](docs/CODING_STANDARD.md). Lint must pass;
  every class and public method has a header comment.
- Keep components apart: moves do not import the brain, avatars do not import
  the app. New dependencies point downward (see the table in ARCHITECTURE).
- Common changes have a recipe:
  - a move → [src/renderer/moves/README.md](src/renderer/moves/README.md)
  - a character → [src/renderer/characters/README.md](src/renderer/characters/README.md)
  - something she understands in chat → a rule in `agent/minds/scripted-mind.js`
    plus its `chat…` lines in `speech/lines.js` (and a unit test)
  - a new kind of mind (e.g. a model provider) → a `Mind` subclass; see
    [docs/AGENT_DESIGN.md](docs/AGENT_DESIGN.md)
  - a model format → a loader entry in `src/renderer/avatars/index.js` and an
    `Avatar` subclass
  - a setting → `shared/pet-config.cjs`, a menu item in `electron/menu.cjs`,
    and where the renderer applies it (`PetApp.#applySettings`)
- Update [docs/PROGRESS.md](docs/PROGRESS.md) in the same pull request: a
  log line for what you did, and any known issue or follow-up you found.
- **Never commit character models, motions or music.** Their authors' terms
  almost never allow redistribution; `models/` and `motions/` are git-ignored
  for that reason. Speech lines must be original writing.
- Commit messages: a short imperative summary line, then what changed and why.
