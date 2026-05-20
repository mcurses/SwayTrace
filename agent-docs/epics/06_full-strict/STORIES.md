# Epic 06: Full strict TypeScript

Fix the three strict-flag categories that were deferred from E01 story 1.5. Goal: remove all three TODOs from `tsconfig.json` so all `strict: true` flags are active.

**Findings Reference:** `agent-docs/epics/01_cleanup-and-gates/STORIES.md` Story 1.5 outcome.

**Why deferred:** flipping `strict: true` surfaced 160 errors; the epic-01 story explicitly allowed splitting if >50 errors.

## Story 6.1 — Fix implicit-any errors (TS7006, 56 cases)

**As a** developer
**I want** every parameter and variable to have an explicit type
**So that** `noImplicitAny: true` can be re-enabled

### Acceptance Criteria
- [ ] Top offenders inventoried in NOTES.md (esp. `src/utils/WebGLUtils.ts`, `src/utils/Utils.ts`)
- [ ] All 56 implicit-any errors fixed with real types (no `any` escape hatch)
- [ ] Remove `noImplicitAny: false` override from `tsconfig.json`
- [ ] `npm run typecheck` passes; build + tests no regression

## Story 6.2 — Fix null/undefined-check errors (~67 cases across several flags)

**As a** developer
**I want** code to handle nullable values explicitly
**So that** `strictNullChecks: true` can be re-enabled

### Acceptance Criteria
- [ ] Categorize errors per file in NOTES.md (Game.ts, Car.ts, MiniMap.ts, etc.)
- [ ] Fix all 67 errors with real null checks, not `!` definite-assignment unless genuinely safe
- [ ] Remove `strictNullChecks: false` override from `tsconfig.json`
- [ ] `npm run typecheck` passes; build + tests no regression

## Story 6.3 — Fix uninitialized-property errors (TS2564, 48 cases)

**As a** developer
**I want** every class property to be initialized in the constructor (or be optional)
**So that** `strictPropertyInitialization: true` can be re-enabled

### Acceptance Criteria
- [ ] Inventory which properties are init'd in `setup()` vs constructor (Game.ts is the main offender)
- [ ] Either: (a) move init to constructor, (b) mark optional `?:`, or (c) use definite-assignment `!` only when init order is verifiable
- [ ] Remove `strictPropertyInitialization: false` override from `tsconfig.json`
- [ ] `npm run typecheck` passes; build + tests no regression
