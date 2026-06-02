# E37 Notes

Source: plan-agent for EditorManager.ts. Depends on E34 + E35 + E36.

## Tools-first cohesion
Each tool owns its full lifecycle (pointer events + state + ghost
render). EditorManager becomes a dispatcher that picks the active
tool and forwards events.

## Bridge wizard
Stays as `document.body.appendChild` modal — explicit defer in
E32.6 NOTES.md. Add `// TODO: bridge-wizard → React Modal` comment.

## Risk
- Multi-domain selection unity (node + deco + mountain) lives at the
  EditorManager level even after split — SelectTool clears opposing
  domains via its handleDown.
- RenderPipeline reads tool ghost paths as PARAMETERS, not direct
  state — pass them in from EditorManager.
- History entries must atomically wrap (editorState.add → commitHistory)
  — EditorManager owns the order.
