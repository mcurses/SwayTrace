# E32 Notes

## Findings reference

Panel inventory captured in this conversation's audit. 15 panels total
across play / editor / debug, of which 5 inject directly into
`document.body`:

- `src/editor/LayerPanel.ts` (pure DOM div)
- `src/editor/SpritePalette.ts` (pure DOM div)
- `src/editor/toast.ts` (toast stack)
- `src/runtime/ui/DayCycleHUD.ts` (debug-only)
- `src/mode/EditorManager.ts:797-836` (bridge wizard modal)

The remainder are React but use inline `position: fixed/absolute`
strings and corner offsets per-panel.

## Sequencing

Story dependency:
- S32.1 ships the primitive — everyone else depends on it.
- S32.2–S32.4 are independent of each other (different panel sets, no
  shared files except the mount file per mode).
- S32.5 depends on S32.4 (editor mount must already host slots).
- S32.6 depends on S32.5 (toast/HUD/wizard ports need the slot host).
- S32.7 closes out.

Parallelization plan: after S32.1 lands, S32.2 + S32.3 + S32.4 + S32.5
can run as independent subagent tasks (different files, no merge
conflicts beyond AppUI / EditorChrome mount files which one agent
should own).

## Decisions

- Mantine Modals (track manager, hotkey help, full-screen wizards)
  stay as Modals — they're full-screen overlays, not corner panels.
  The slot system only governs "panels glued to an edge."
- Toast stacks DO use a slot (`BC`) because they have a corner address
  and benefit from being in the same layout layer as other panels.
- `pointer-events: none` on the slot is the contract that lets the
  canvas keep its full mouse-pickup area even as the slot extends out
  toward edges; per-child `pointer-events: auto` re-enables clicks
  inside the actual panel.

## S32.6 — Bridge wizard deferred

The `editor-bridge-wizard` overlay in `EditorManager.ts:797-836` is a
full-screen modal built with imperative DOM (`document.createElement`,
`overlay.innerHTML = ...`, manually-wired button event listeners). It
is NOT a corner-anchored panel — it's a centered modal that should
become a Mantine Modal eventually. Porting it requires rewriting the
form, the event handlers, and the per-input state management — well
beyond a slot-migration.

S32.6 ACs explicitly allow option (b): defer with rationale. Filed as
a follow-up patch candidate (likely P099 or its own small epic). The
wizard is unaffected by the slot system since it has its own backdrop
+ z-index 2000 and doesn't overlap any corner panel.

Toast stack (editor `toast.ts`) and `DayCycleHUD` got migrated to
slot-managed host divs (option (a) of S32.6) — they're both
corner-anchored so the slot model fits naturally.
