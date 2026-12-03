# Coding standard

This project follows the **SE-EDU Java coding standard (basic + intermediate
rules)**, read for JavaScript. Where that standard is silent, follow the
[Google JavaScript style guide](https://google.github.io/styleguide/jsguide.html).
`npm run lint` checks everything a tool can check (see `eslint.config.mjs`);
`npm run lint:fix` fixes the layout rules. The rest is for code review.

Each rule says where it comes from: ⭐ basic, ⭐⭐ intermediate, ➕ added for
this codebase.

## Naming

| Rule | Good | Bad |
| --- | --- | --- |
| ⭐ Files and folders are lower case, words joined with `-` (the JS equivalent of lower-case packages). | `motion-director.js`, `avatars/mmd/` | `MotionDirector.js` |
| ⭐ Classes are nouns in PascalCase. | `MotionDirector`, `GrantSolver` | `motionDirector`, `Solve` |
| ⭐ Variables, parameters and properties are camelCase. | `restPose`, `unitsPerHeight` | `rest_pose` |
| ⭐ Module-level constants are SCREAMING_SNAKE_CASE. | `BLEND_SECONDS`, `MAX_SUBSTEPS` | `blendTime` |
| ⭐ Functions and methods are verbs in camelCase. | `computeEnvelope()`, `poseArm()` | `envelope()`, `arm()` |
| ⭐⭐ Acronyms are not upper case inside names. | `loadMmdMotion` is preferred for new names | `exportHTMLSource` |
| ⭐ Everything is written in English (comments in American English). Bone names keyed to real model files (`'左足首'`) are data, not names, and stay as they are. | | |
| ⭐⭐ Short names only for short scopes: `i`, `j` for loop indices, `x`/`y`/`dt` where the meaning is standard. Anything that lives longer than a few lines gets a full name. | `strength`, `moveTime` | `e`, `c.t` |
| ⭐ Booleans sound like booleans: `is`, `has`, `was`, `can`, `should`. | `isPlaying`, `hasGreeted` | `playing`, `greeted` |
| ⭐ Collections are plural. | `bones`, `idleSpecs` | `boneList`, `idleSpec` |
| ⭐⭐ Related constants share a prefix. | `BODY_TYPE_KINEMATIC`, `BODY_TYPE_DYNAMIC` | `KINEMATIC`, `DYNAMIC_TYPE` |
| ➕ Units go in the name when they are not obvious. | `BLEND_SECONDS`, `TICK_MS` | `BLEND`, `TICK` |
| ➕ Test names read `featureUnderTest_scenario_expectedBehavior` when tests are named functions; check labels in the smoke tests are plain sentences. | | |

Known exceptions, kept for compatibility: `MMDAvatar`, `MMDMotion`,
`MMDPhysicsDriver`, `applyMMDShading` (three.js's own `MMDLoader` naming), and
the `Pose` fields `q`, `hips`, `expr` and the animator's `T`, which every move
and avatar uses. New code follows the rule.

## Layout

- ⭐ Indent with **4 spaces**, never tabs.
- ⭐ Lines are at most **120** characters (aim for 110).
- ⭐ Wrapped lines are indented **8** spaces more than the line they continue.
  (Object and array literals that open a block are indented 4, as in
  Google style.)
- ⭐⭐ Break after a comma, and **before** an operator (`+`, `&&`, `?`, `:`,
  `.` in a chain). Keep a function name attached to its `(`. Prefer breaking
  at a higher level (outside parentheses) to a lower one.
- ⭐ K&R ("Egyptian") braces.
- ⭐ Every `if`, `else`, `for`, `while` and `do` body has braces, and the
  body is on its own line — no `if (x) return;`.
- ⭐ `switch`: cases indented one level; a case that falls through says
  `// Fallthrough`; always a `default`.
- ⭐ `try { } catch (error) { }` — name the caught value; if it is ignored,
  the block holds a comment saying why.
- ⭐⭐ Spaces around operators, after commas and keywords, after `;` in a
  `for` header.
- ⭐⭐ Separate logical steps inside a function with one blank line, ideally
  each with a short comment.

## Statements

- ⭐ Every file is a module in a folder for its component (the "put every class
  in a package" rule).
- ⭐⭐ Imports in a consistent order: third-party packages first (`three`,
  `three/examples/...`, `electron`, `node:*`), then project modules by path.
- ⭐ Import named bindings explicitly; no `import *` except the `THREE`
  namespace.
- ⭐⭐ `const` by default, `let` when reassigned, never `var`; one declaration
  per statement; declare in the smallest scope, initialized where declared.
- ⭐⭐ **No public mutable state that others must not touch.** Internal state
  is a `#private` field; what other components read is a getter or a
  documented public property. A plain data object (a spec, a settings object,
  a `Pose`) may have public fields.
- ⭐ Loop and conditional bodies always in braces (see Layout).
- ➕ `===` / `!==` only.
- ➕ No magic numbers in logic: name tuning values as constants at the top of
  the module with a comment saying what they mean and in what unit. Pose
  angles inside a move definition are the exception — they *are* the content.

## Comments

- ⭐ English, indented with the code they describe.
- ⭐⭐ **Every class and every public method / exported function has a header
  comment** (JSDoc). Exceptions: getters and setters, overrides whose parent
  doc applies as is (write `/** {@inheritDoc} */`), and test code.
- ⭐ JSDoc form:

  ```js
  /**
   * Returns the window size for a size setting, wide enough for the model.
   *
   * @param {string} sizeName 'small', 'medium', 'large' or 'huge'.
   * @param {number} halfWidth Half the model's width, in body heights.
   * @return {{width: number, height: number}} Window size in pixels.
   */
  ```

  - `/**` on its own line; first sentence is a summary that starts with a
    verb in third person: *Returns…*, *Loads…*, *Applies…* (not *Return…*).
  - Blank ` *` line between the description and the tags.
  - Every `@param` or none; each description ends with a period.
  - `@return` may be left out when nothing is returned or it is obvious.
  - No blank line between the comment and what it documents.
- One-line JSDoc for fields: `/** Seconds since the animator started. */`.
- ➕ Explain **why**, not what: the codebase's comments carry the reasons
  behind numbers and orderings (why physics runs at a fixed rate, why blending
  happens after IK). Keep them up to date when the code changes.

## Applying it

- Run `npm run lint` before every commit; CI and reviewers treat lint errors
  as failures.
- `npm run lint:fix` fixes layout but **inserts empty JSDoc stubs** for
  missing header comments; lint keeps failing until they are filled in.
- When touching older code that breaks a review-only rule (naming, private
  state), fix it in the same change if it is local, otherwise note it in
  [PROGRESS.md](PROGRESS.md) under *Clean-up*.
