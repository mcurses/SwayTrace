# Epic 03: State unification

Single source of truth for game state via `GameState` + `EventBus`. `Game` stops mutating fields directly; all state changes flow through events.

**Findings Reference:** `findings/audit-2026-05.md` Part 3 ("State fragmented across three stores", "`Game.ts:472–474` writes state then re-reads it").

## Story 3.1 — Inventory state writers and readers

**As a** developer
**I want** a documented inventory of every place `Game.ts` mutates session/score/player state
**So that** I can route them through `GameState` + `EventBus` deliberately

### Acceptance Criteria
- [ ] `NOTES.md` lists every write to `this.session`, `this.state`, `localPlayer.score`, etc., with file:line
- [ ] Each entry tagged: keep-direct / route-through-state / route-through-event
- [ ] No code change yet — pure analysis

## Story 3.2 — Remove setScore→getSession round-trip

**As a** developer
**I want** the `Game.ts:472–474` pattern (write then re-read) eliminated
**So that** Game trusts its own state and the bug surface shrinks

### Acceptance Criteria
- [ ] No `this.session = this.state.getSession()` calls immediately after a setter
- [ ] State writes update `Game`'s view via event subscription, not re-read
- [ ] Build, typecheck, tests pass

## Story 3.3 — Route score / lap / session writes through EventBus

**As a** developer
**I want** changes to score, lap, and session state to emit events that subscribers react to
**So that** UI, network, and persistence layers don't have to poll

### Acceptance Criteria
- [ ] `score.changed`, `lap.completed`, `session.changed` events emitted at the write site
- [ ] UI subscribes instead of being imperatively called
- [ ] At least one redundant imperative call (e.g. `ui.updateScores(...)`) removed because the subscription handles it
- [ ] Build, typecheck, tests pass

## Story 3.4 — Document state contract

**As a** future-me
**I want** `agent-docs/findings/state-contract.md` describing where state lives and the rules for mutating it
**So that** the next epic (server-authoritative) starts from a known foundation

### Acceptance Criteria
- [ ] `state-contract.md` exists with: store map (GameState / Game live fields / NetworkController view), write rules, event catalog
- [ ] Updates to this file are required whenever the contract changes (note in CLAUDE.md)
