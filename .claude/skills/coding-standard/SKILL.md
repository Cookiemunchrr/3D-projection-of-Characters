---
name: coding-standard
description: The project's coding standard (SE-EDU Java coding standard, basic + intermediate, read for JavaScript). Use before writing, refactoring or reviewing any code in this repository, and when asked whether code follows the standard.
---

# Coding standard

The full standard, with rationale and examples, is
[docs/CODING_STANDARD.md](../../../docs/CODING_STANDARD.md). Read it once per
session before editing code. This file is the working checklist.

## Before you write

- Put the code in the component it belongs to (see docs/ARCHITECTURE.md);
  dependencies point downward only. Prefer the registries — `defineMove`,
  `CHARACTERS`, `AVATAR_LOADERS` — over special cases.
- New tuning numbers become `SCREAMING_SNAKE_CASE` constants at the top of the
  module, with a comment giving meaning and unit.

## While you write

- 4-space indent, ≤ 120 columns, wrapped lines +8, break **before**
  operators and after commas.
- K&R braces; every `if` / `else` / loop body in braces on its own line.
- Names: classes are PascalCase nouns, functions are camelCase verbs,
  booleans start with `is` / `has` / `was` / `can` / `should`, collections are
  plural, constants SCREAMING_SNAKE_CASE, no one-letter names outside tiny
  scopes (`i`, `j`, `x`, `y`, `dt`).
- Internal state in `#private` fields; expose what others read through a
  getter or a documented public property.
- `const` first, `let` when reassigned, never `var`; `===` only.
- Header JSDoc on every class and every public method / exported function:
  summary sentence starting with a third-person verb ("Returns …",
  "Loads …"), blank ` *` line, `@param` for all parameters or none, each
  ending in a period, `@return` unless obvious. Overrides may use
  `/** {@inheritDoc} */`.
- Comments explain why. Keep existing "why" comments when moving code.

## After you write

1. `npm run lint:fix`, then `npm run lint` until clean. `lint:fix` inserts
   empty `/** */` stubs for missing header comments; lint then reports them
   ("Missing JSDoc block description") until you write real ones.
2. Do not silence rules with `eslint-disable` to get there.
3. Review the diff against the checklist above for the rules lint cannot
   check: naming, booleans, plurals, private state, magic numbers, comment
   wording.
4. `npm test`.
5. Add a line to docs/PROGRESS.md (*Log*, and *Clean-up* items for older code
   you saw but did not fix).

## Reviewing

Report each deviation as `file:line — rule — suggested fix`, most important
first. Layout issues that `lint:fix` handles need not be listed one by one.
