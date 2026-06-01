# E33 Notes

## Why now

E32 unified the layout in code (`PanelSlot` 8-anchor system), but
the visible UX still didn't make sense — the user reported "code-
seitig macht das UI-System Sinn, aber UI-technisch noch nicht."
The trigger was a screenshot showing Inspector + LayerPanel
overflowing the right column and colliding with SpritePalette.

Two design subagents audited independently and converged: same
generic layout primitive cannot serve both racing and editing. The
synthesis: keep PanelSlot for play (it's correct for sparse HUDs),
add a structured `Sidebar` primitive for editor (because authoring
needs density).

## Two-designer audit takeaways

Both designers agreed on:
1. Track Settings must leave Inspector — it's the root cause of the
   overflow.
2. Inspector is selection-context-only.
3. Play-mode Highscore + Leaderboard should be opt-in, not always
   on.
4. SpritePalette is contextual to the Decor tool.

They disagreed on modal-vs-alongside for secondary panels;
synthesis chose alongside (tabs in a Sidebar) for editor because
density is the editor's first-class concern, and modal-on-hotkey
for play because racing wants minimalism.

## Sequencing

S33.1 (extract TrackSettings) is independent; can run first.
S33.2 (Sidebar primitive) is independent; can run in parallel
with S33.1.
S33.3 depends on S33.1 + S33.2.
S33.4 + S33.5 (play-mode tightening) are independent of editor work.
S33.6 cleanup runs after S33.3.
S33.7 closes the epic.

## Decisions

- The Sidebar primitive is intentionally specific (tabbed, framed,
  drag-resizable, full-height). It's not "PanelSlot v2" — it's a
  different shape because editor and HUD are different problems.
- We don't restore the old "U-key toggles everything" behavior.
  Per-panel toggles are easier to reason about and align with
  Designer A's "progressive disclosure" stance.
- Sidebar width is local UI state; not persisted to localStorage
  (yet). If users want a wider default, file a follow-up.
- Sprites tab appearing/disappearing based on tool is a UX bet —
  it's "contextual tools" idea from both designers. If it feels
  janky in testing, fallback is to keep Sprites tab always present.
