/**
 * E37.4 — editor input handlers — extracted verbatim from EditorManager.
 *
 * Owns setupInput (the big keyboard + mouse + wheel setup) plus all
 * mouse handlers (down/move/up/double-click) and the per-tool handlers
 * (pen, select, finish, decor) + the hit-test helpers and cursor logic.
 *
 * Pure code move (E37.4); behaviour unchanged. `this.field` calls route
 * to `this.s.field` (typed-`any` back-ref to EditorManager).
 */
import { editorOwnsTab, EDITOR_DIALOG_SELECTOR } from './editorTabKey';
import { EDITOR_TO_WORLD_SCALE } from '../config/Scale';
import { nodesInRect, toggleSelection } from '../editor/selection';
import { layersPresentAtX } from '../editor/depthLookup';
import { computeBrushStamps, stampsToDecorations } from '../editor/brushTool';
import { applyBridgeWizard } from '../editor/bridgeWizard';
import { showToast } from '../editor/toast';
import { deleteManyPrompt, needsDeleteConfirmation } from '../editor/confirmCopy';
import type { TerrainFeature } from '../editor/EditorState';
import { featureFootprintRadius } from '../editor/terrainFeatureUtil';
import { pointInModelFeature } from '../editor/modelFeature';

// Mirrored from EditorManager (was a private static there).
const INSERTION_THRESHOLD_PX = 45;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EM = any;

export class EditorInputHandlers {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private em: any) {}

    private get s(): EM {
        return this.em as unknown as EM;
    }

    setupInput(): void {
        if (!this.s.editorCanvas) return;
        
        this.s.editorCanvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.s.editorCanvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.s.editorCanvas.addEventListener('mouseup', (e) => this.handleMouseUp(e));
        this.s.editorCanvas.addEventListener('dblclick', (e) => this.handleDoubleClick(e));
        
        // Track modifier keys
        document.addEventListener('keydown', (e) => {
            this.s.modifierKeys.alt = e.altKey;
            this.s.modifierKeys.shift = e.shiftKey;
            this.s.modifierKeys.cmd = e.metaKey || e.ctrlKey;

            // 15.5 — copy/paste mountains. Runs BEFORE the V-tool hotkey
            // so Cmd+V never accidentally switches to Select. Disabled
            // while a text input is focused so native clipboard works in
            // form fields (e.g. the mountain stats panel inputs).
            if ((e.metaKey || e.ctrlKey) && (e.key === 'c' || e.key === 'C')
                && this.s.isVisible() && !this.s.isTextInputFocused()
                && this.s.selectedTerrainFeatureIds.size > 0 && this.s.editorState
            ) {
                this.s.mountainClipboard = this.s.editorState.terrainFeatures
                    .filter(f => this.s.selectedTerrainFeatureIds.has(f.id))
                    .map(f => ({ ...f }));
                showToast(
                    this.s.mountainClipboard.length === 1
                        ? 'Copied 1 mountain'
                        : `Copied ${this.s.mountainClipboard.length} mountains`,
                    'info', 1000,
                );
                e.preventDefault();
                return;
            }
            if ((e.metaKey || e.ctrlKey) && (e.key === 'v' || e.key === 'V')
                && this.s.isVisible() && !this.s.isTextInputFocused()
                && this.s.mountainClipboard.length > 0 && this.s.editorState
            ) {
                // Anchor paste at cursor world if available; otherwise
                // offset by a small fixed amount so the pasted set
                // doesn't sit on top of the original.
                let dx = 60, dy = 60;
                const cx = this.s.mountainClipboard.reduce((s, f) => s + f.x, 0) / this.s.mountainClipboard.length;
                const cy = this.s.mountainClipboard.reduce((s, f) => s + f.y, 0) / this.s.mountainClipboard.length;
                if (this.s.cursorWorld) {
                    dx = this.s.cursorWorld.x - cx;
                    dy = this.s.cursorWorld.y - cy;
                }
                const now = Date.now();
                const pasted: TerrainFeature[] = this.s.mountainClipboard.map((f, i) => ({
                    ...f,
                    id: `mtn_${now}_${i}_${Math.random().toString(36).slice(2, 7)}`,
                    x: f.x + dx,
                    y: f.y + dy,
                }));
                for (const f of pasted) this.s.editorState.addTerrainFeature(f);
                this.s.selectedTerrainFeatureIds = new Set(pasted.map(f => f.id));
                this.s.selectedTerrainFeatureId = pasted[0].id;
                this.s.editorState.markDirty();
                this.s.commitHistory('paste-mountain');
                this.s.rerenderRequested = true;
                this.s.updateMountainEditUI();
                showToast(
                    pasted.length === 1
                        ? 'Pasted 1 mountain (Cmd+Z to undo)'
                        : `Pasted ${pasted.length} mountains (Cmd+Z to undo)`,
                    'success', 1500,
                );
                e.preventDefault();
                return;
            }

            // 10.2 — selected decoration: Delete removes it. (Skip while a
            // text input is focused so Backspace edits the input instead.)
            if ((e.key === 'Delete' || e.key === 'Backspace') && this.s.isVisible() && !this.s.isTextInputFocused() && this.s.selectedDecorationId && this.s.editorState) {
                this.s.editorState.removeDecoration(this.s.selectedDecorationId);
                this.s.selectedDecorationId = null;
                this.s.editorState.markDirty();
                this.s.commitHistory('delete-decor');
                e.preventDefault();
                return;
            }
            // E15/15.5 — selected mountains: Delete removes all of them.
            if ((e.key === 'Delete' || e.key === 'Backspace') && this.s.isVisible() && !this.s.isTextInputFocused() && this.s.selectedTerrainFeatureIds.size > 0 && this.s.editorState) {
                const ids = [...this.s.selectedTerrainFeatureIds];
                const deleteMountains = (): void => {
                    if (!this.s.editorState) return;
                    for (const id of ids) this.s.editorState.removeTerrainFeature(id);
                    this.s.selectedTerrainFeatureId = null;
                    this.s.selectedTerrainFeatureIds = new Set();
                    this.s.editorState.markDirty();
                    this.s.commitHistory('delete-mountain');
                    this.s.rerenderRequested = true;
                    this.s.updateMountainEditUI();
                    showToast(
                        ids.length === 1 ? 'Mountain deleted (Cmd+Z to undo)' : `Deleted ${ids.length} mountains (Cmd+Z to undo)`,
                        'info', 1500,
                    );
                };
                e.preventDefault();
                if (needsDeleteConfirmation(ids.length)) {
                    // E63.7 — the app's own dialog; the keypress is already handled.
                    void this.s.askConfirm(deleteManyPrompt('mountains', ids.length)).then((yes: boolean) => { if (yes) deleteMountains(); });
                } else {
                    deleteMountains();
                }
                return;
            }
            // Handle node deletion (single OR multi). Skip while a text
            // input is focused so Backspace edits the input.
            if ((e.key === 'Delete' || e.key === 'Backspace') && this.s.isVisible() && !this.s.isTextInputFocused()) {
                if (this.s.editorPath && this.s.editorState && this.s.editorUI) {
                    const targets = this.s.selectedNodeIds.size > 0
                        ? [...this.s.selectedNodeIds]
                        : (this.s.selectedNodeId ? [this.s.selectedNodeId] : []);
                    if (targets.length > 0) {
                        const deleteNodes = (): void => {
                            if (!this.s.editorPath || !this.s.editorState || !this.s.editorUI) return;
                            for (const id of targets) {
                                this.s.editorPath.removeNode(id);
                                this.s.editorState.removeNode(id);
                            }
                            this.s.selectedNodeId = null;
                            this.s.selectedNodeIds = new Set();
                            this.s.selectedHandle = null;
                            this.s.editorState.markDirty();
                            this.s.editorUI.updateNodeSelection(null, this.s.editorState.centerPath);
                            this.s.refreshSeamOverrideUI();
                            this.s.commitHistory('delete');
                            if (targets.length > 1) {
                                showToast(`Deleted ${targets.length} nodes (Cmd+Z to undo)`, 'info');
                            }
                        };
                        e.preventDefault();
                        if (needsDeleteConfirmation(targets.length)) {
                            // E63.7 — the app's own dialog; the keypress is already handled.
                            void this.s.askConfirm(deleteManyPrompt('nodes', targets.length)).then((yes: boolean) => { if (yes) deleteNodes(); });
                        } else {
                            deleteNodes();
                        }
                    }
                }
            }

            // 8.1 — F to fit-all, 1 to reset to 1:1 centered.
            // 8.2 — V/P/L/D tool hotkeys, Esc returns to select + clears selection.
            // (Cmd+A / Cmd+Z lives in this block too, so we can't blanket-skip
            // on cmd here — bare-letter hotkeys check `!e.metaKey && !e.ctrlKey`
            // individually so Cmd+V doesn't fall through to V→select etc.)
            if (this.s.isVisible() && !this.s.isTextInputFocused()) {
                const noCmd = !(e.metaKey || e.ctrlKey);
                if ((e.key === 'f' || e.key === 'F') && noCmd) {
                    this.s.fitViewToContent();
                    e.preventDefault();
                } else if (e.key === '1' && noCmd) {
                    if (this.s.editorViewport && this.s.editorState) {
                        this.s.editorViewport.reset(this.s.editorState.mapSize);
                    }
                    e.preventDefault();
                } else if ((e.key === 'v' || e.key === 'V') && noCmd) {
                    this.s.activateTool('select');
                    e.preventDefault();
                } else if ((e.key === 'p' || e.key === 'P') && noCmd) {
                    this.s.activateTool('pen');
                    e.preventDefault();
                } else if ((e.key === 'l' || e.key === 'L') && noCmd) {
                    this.s.activateTool('finish');
                    e.preventDefault();
                } else if ((e.key === 'd' || e.key === 'D') && noCmd) {
                    this.s.activateTool('decor');
                    if (!this.s.pickedSprite) {
                        this.s.spritePalette?.setVisibility(true);
                        showToast('Decor tool — pick a sprite from the palette, then click to place', 'info');
                    }
                    e.preventDefault();
                } else if ((e.key === 'r' || e.key === 'R') && noCmd) {
                    this.s.activateTool('brush');
                    e.preventDefault();
                } else if ((e.key === 'm' || e.key === 'M') && noCmd) {
                    this.s.activateTool('mountain');
                    e.preventDefault();
                } else if (e.key === 'Escape') {
                    this.s.activateTool('select');
                    this.s.selectedNodeId = null;
                    this.s.selectedNodeIds = new Set();
                    this.s.selectedHandle = null;
                    this.s.selectedDecorationId = null;
                    this.s.selectedTerrainFeatureId = null;
                    this.s.selectedTerrainFeatureIds = new Set();
                    this.s.editorUI?.updateNodeSelection(null, this.s.editorState?.centerPath ?? []);
                    this.s.refreshSeamOverrideUI();
                    this.s.updateMountainEditUI();
                    e.preventDefault();
                } else if (e.key === '?' && noCmd) {
                    this.s.showScaleAnchor = !this.s.showScaleAnchor;
                    try { localStorage.setItem('swaytrace.editor.scaleAnchor', this.s.showScaleAnchor ? '1' : '0'); } catch {}
                    e.preventDefault();
                } else if ((e.key === 'h' || e.key === 'H') && noCmd) {
                    this.s.showDepthHUD = !this.s.showDepthHUD;
                    try { localStorage.setItem('swaytrace.editor.depthHUD', this.s.showDepthHUD ? '1' : '0'); } catch {}
                    e.preventDefault();
                } else if ((e.key === 'x' || e.key === 'X') && noCmd) {
                    this.s.showCrossSection = !this.s.showCrossSection;
                    try { localStorage.setItem('swaytrace.editor.crossSection', this.s.showCrossSection ? '1' : '0'); } catch {}
                    e.preventDefault();
                } else if ((e.key === 'b' || e.key === 'B') && noCmd) {
                    this.s.openBridgeWizard();
                    e.preventDefault();
                } else if (e.key === 'Tab' && editorOwnsTab({
                    shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
                    activeTag: document.activeElement?.tagName ?? null,
                    dialogOpen: document.querySelector(EDITOR_DIALOG_SELECTOR) !== null,
                })) {
                    this.s.previewMode = !this.s.previewMode;
                    e.preventDefault();
                } else if ((e.key === '[' || e.key === ']') && this.s.editorState) {
                    // 10.2 — selected decoration: [/] adjusts its aboveLayer.
                    if (this.s.selectedDecorationId) {
                        const d = this.s.editorState.decorations.find(x => x.id === this.s.selectedDecorationId);
                        if (d) {
                            d.aboveLayer = Math.max(-100, Math.min(10, (d.aboveLayer ?? 1) + (e.key === ']' ? 1 : -1)));
                            this.s.editorState.markDirty();
                            this.s.commitHistory('decor-layer');
                            showToast(`Decoration aboveLayer: ${d.aboveLayer}`, 'info', 1200);
                        }
                        e.preventDefault();
                        return;
                    }
                    const targets = this.s.selectedNodeIds.size > 0
                        ? [...this.s.selectedNodeIds]
                        : (this.s.selectedNodeId ? [this.s.selectedNodeId] : []);
                    if (targets.length > 0) {
                        const layersAfter = new Set<number>();
                        for (const id of targets) {
                            const node = this.s.editorState.centerPath.find(n => n.id === id);
                            if (!node) continue;
                            const cur = node.layer ?? 0;
                            const next = Math.max(-100, Math.min(10, cur + (e.key === ']' ? 1 : -1)));
                            this.s.editorState.setNodeLayer(id, next);
                            layersAfter.add(next);
                        }
                        this.s.editorUI?.updateNodeSelection(this.s.selectedNodeId, this.s.editorState.centerPath);
                        this.s.refreshSeamOverrideUI();
                        this.s.commitHistory('relayer');
                        const layerLabel = layersAfter.size === 1 ? `${[...layersAfter][0]}` : `${Math.min(...layersAfter)}–${Math.max(...layersAfter)}`;
                        showToast(`Layer: ${layerLabel} (${targets.length} node${targets.length === 1 ? '' : 's'})`, 'info', 1200);
                    }
                    e.preventDefault();
                } else if (this.s.modifierKeys.cmd && (e.key === 'a' || e.key === 'A') && this.s.editorState) {
                    this.s.selectedNodeIds = new Set(this.s.editorState.centerPath.map(n => n.id));
                    this.s.selectedNodeId = this.s.editorState.centerPath[0]?.id ?? null;
                    this.s.editorUI?.updateNodeSelection(this.s.selectedNodeId, this.s.editorState.centerPath);
                    this.s.updateNodeWidthControl();
                    showToast(`Selected ${this.s.selectedNodeIds.size} node${this.s.selectedNodeIds.size === 1 ? '' : 's'}`, 'info', 1500);
                    e.preventDefault();
                } else if (this.s.modifierKeys.cmd && (e.key === 'z' || e.key === 'Z')) {
                    if (e.shiftKey) {
                        this.s.restoreFromHistory(this.s.history.redo());
                    } else {
                        this.s.restoreFromHistory(this.s.history.undo());
                    }
                    e.preventDefault();
                }
            }
        });
        
        document.addEventListener('keyup', (e) => {
            this.s.modifierKeys.alt = e.altKey;
            this.s.modifierKeys.shift = e.shiftKey;
            this.s.modifierKeys.cmd = e.metaKey || e.ctrlKey;
        });
    }


    handleMouseDown(e: MouseEvent): void {
        if (!this.s.editorViewport || !this.s.editorState || !this.s.editorPath) return;
        // 10.4 — preview mode disables editing input.
        if (this.s.previewMode) return;

        if (e.button === 1 || (e.button === 0 && this.s.modifierKeys.cmd)) {
            return;
        }
        
        const rect = this.s.editorCanvas!.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;
        const world = this.s.editorViewport.screenToWorld(screenX, screenY);
        
        this.s.dragStart = { x: world.x, y: world.y };
        
        switch (this.s.currentTool) {
            case 'pen':
                this.handlePenToolDown(world.x, world.y);
                this.s.commitHistory('pen');
                break;
            case 'select':
                this.handleSelectToolDown(world.x, world.y);
                break;
            case 'finish':
                this.handleFinishTool(world.x, world.y);
                this.s.commitHistory('set-finish');
                break;
            case 'decor':
                this.handleDecorTool(world.x, world.y);
                this.s.commitHistory('add-decor');
                break;
            case 'brush':
                this.s.brushDragPath = [{ x: world.x, y: world.y }];
                this.s.isDragging = true;
                break;
            case 'mountain':
                this.s.mountainDragPath = [{ x: world.x, y: world.y }];
                this.s.isDragging = true;
                break;
        }
    }


    handleMouseMove(e: MouseEvent): void {
        if (!this.s.editorViewport || !this.s.editorState || !this.s.editorPath) return;

        const rect = this.s.editorCanvas!.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;
        const world = this.s.editorViewport.screenToWorld(screenX, screenY);

        // 8.4 — always track cursor world position so overlays (car silhouette,
        // depth HUD in E09) follow it regardless of drag state.
        this.s.cursorWorld = world;

        if (this.s.isDragging && this.s.dragStart) {
            const dx = world.x - this.s.dragStart.x;
            const dy = world.y - this.s.dragStart.y;

            if (this.s.currentTool === 'pen' && this.s.isCreatingNode) {
                this.handlePenToolDrag(dx, dy);
            } else if (this.s.currentTool === 'select') {
                this.handleSelectToolDrag(world.x, world.y, dx, dy);
            } else if (this.s.currentTool === 'brush' && this.s.brushDragPath) {
                this.s.brushDragPath.push({ x: world.x, y: world.y });
            } else if (this.s.currentTool === 'mountain' && this.s.mountainDragPath) {
                this.s.mountainDragPath.push({ x: world.x, y: world.y });
            }
        }

        // E14 UX — cursor feedback. Lets the user see that hovering a
        // decoration with Alt/Shift held changes the drag verb.
        this.updateCanvasCursor(world, e);
    }


    handleMouseUp(e: MouseEvent): void {
        const wasDragging = this.s.isDragging;
        const hadHandleSelected = !!this.s.selectedHandle;
        if (this.s.marqueeDrag && this.s.editorState) {
            const { fromWorld, toWorld, additive } = this.s.marqueeDrag;
            const inside = nodesInRect(this.s.editorState.centerPath, {
                x0: fromWorld.x, y0: fromWorld.y, x1: toWorld.x, y1: toWorld.y,
            });
            if (additive) {
                for (const id of inside) this.s.selectedNodeIds.add(id);
            } else {
                this.s.selectedNodeIds = new Set(inside);
            }
            this.s.selectedNodeId = this.s.selectedNodeIds.size > 0
                ? (inside[0] ?? this.s.selectedNodeIds.values().next().value ?? null)
                : null;
            // 15.5 — marquee also picks mountains whose center lies inside.
            const minX = Math.min(fromWorld.x, toWorld.x);
            const maxX = Math.max(fromWorld.x, toWorld.x);
            const minY = Math.min(fromWorld.y, toWorld.y);
            const maxY = Math.max(fromWorld.y, toWorld.y);
            const mtnInside = this.s.editorState.terrainFeatures
                .filter(f => f.x >= minX && f.x <= maxX && f.y >= minY && f.y <= maxY)
                .map(f => f.id);
            if (additive) {
                for (const id of mtnInside) this.s.selectedTerrainFeatureIds.add(id);
            } else {
                this.s.selectedTerrainFeatureIds = new Set(mtnInside);
            }
            if (this.s.selectedTerrainFeatureIds.size === 0) {
                this.s.selectedTerrainFeatureId = null;
            } else if (!this.s.selectedTerrainFeatureId || !this.s.selectedTerrainFeatureIds.has(this.s.selectedTerrainFeatureId)) {
                this.s.selectedTerrainFeatureId = mtnInside[0] ?? this.s.selectedTerrainFeatureIds.values().next().value ?? null;
            }
            this.s.marqueeDrag = null;
            this.s.updateEditorUI();
            this.s.updateNodeWidthControl();
            this.s.updateMountainEditUI();
        }
        // 10.3 — finalise brush stroke into actual decorations as one undo entry.
        if (this.s.currentTool === 'brush' && this.s.brushDragPath && this.s.editorState) {
            const sprite = this.s.pickedSprite?.src ?? 'assets/decor/palm.svg';
            const stamps = computeBrushStamps(this.s.brushDragPath, this.s.brushSettings);
            const decos = stampsToDecorations(stamps, sprite, this.s.brushSettings.aboveLayer);
            for (const d of decos) this.s.editorState.addDecoration(d);
            if (decos.length > 0) {
                this.s.editorState.markDirty();
                this.s.commitHistory('brush-stroke');
            }
            this.s.brushDragPath = null;
        }
        // E15 — finalise mountain stroke into TerrainFeatures.
        if (this.s.currentTool === 'mountain' && this.s.mountainDragPath && this.s.editorState) {
            const features = this.s.mountainsFromPath(this.s.mountainDragPath);
            for (const f of features) this.s.editorState.addTerrainFeature(f);
            if (features.length > 0) {
                this.s.editorState.markDirty();
                this.s.commitHistory('mountain-stroke');
                this.s.rerenderRequested = true;
                showToast(`Placed ${features.length} mountain${features.length === 1 ? '' : 's'} (Cmd+Z to undo)`, 'success');
            }
            this.s.mountainDragPath = null;
        }
        // E15 / 15.5 — finalise mountain move/scale into one history entry.
        // Anchor's origin row decides whether anything changed (anchor is
        // always in `partners`); same verb applies to the whole group.
        if (wasDragging && this.s.selectedTerrainFeatureId && this.s.mountainDragAnchor && this.s.editorState) {
            const f = this.s.editorState.terrainFeatures.find(t => t.id === this.s.selectedTerrainFeatureId);
            if (f) {
                const moved = f.x !== this.s.mountainDragAnchor.originX || f.y !== this.s.mountainDragAnchor.originY;
                const scaled = featureFootprintRadius(f) !== this.s.mountainDragAnchor.originRadius;
                const n = this.s.mountainDragAnchor.partners.size;
                if (scaled) {
                    this.s.commitHistory('scale-mountain');
                    showToast(
                        n > 1
                            ? `Scaled ${n} features`
                            : (f.kind === 'model'
                                ? `Model width: ${Math.round(f.scale)}`
                                : `Mountain radius: ${Math.round(f.baseRadius)}`),
                        'info', 1200,
                    );
                } else if (moved) {
                    this.s.commitHistory('move-mountain');
                    if (n > 1) showToast(`Moved ${n} mountains`, 'info', 1200);
                }
            }
            this.s.mountainDragAnchor = null;
            this.s.updateMountainEditUI();
        }
        if (wasDragging && this.s.currentTool !== 'brush' && this.s.currentTool !== 'mountain' && this.s.selectedTerrainFeatureIds.size === 0 && this.s.editorState) {
            // One history entry per drag interaction (drag-handle drag-node drag-group).
            this.s.commitHistory(hadHandleSelected ? 'drag-handle' : 'drag-node');
        }
        this.s.isDragging = false;
        this.s.isCreatingNode = false;
        this.s.dragStart = null;
        this.s.groupDragLastWorld = null;
    }


    handleDoubleClick(e: MouseEvent): void {
        if (!this.s.editorViewport || !this.s.editorState || !this.s.editorPath) return;
        
        const rect = this.s.editorCanvas!.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;
        const world = this.s.editorViewport.screenToWorld(screenX, screenY);
        
        if (this.s.currentTool === 'select') {
            const nodeId = this.s.editorPath.hitTestNode(world, 15);
            if (nodeId) {
                this.s.editorPath.toggleNodeType(nodeId);
                this.s.editorState.markDirty();
                this.s.updateEditorUI();
            }
        }
    }


    handlePenToolDown(x: number, y: number): void {
        if (!this.s.editorState || !this.s.editorPath || !this.s.editorViewport) return;
        
        if (this.s.editorState.centerPath.length >= 2) {
            const closest = this.s.editorPath.getClosestPoint({ x, y });
            if (closest) {
                const distance = Math.sqrt(
                    Math.pow(closest.point.x - x, 2) + 
                    Math.pow(closest.point.y - y, 2)
                );
                const worldThresh = INSERTION_THRESHOLD_PX / this.s.editorViewport.getTransform().scale;
                
                if (distance <= worldThresh) {
                    const newNode = this.s.editorPath.insertNodeAtT(closest.t);
                    this.s.editorState.centerPath = this.s.editorPath.getNodes();
                    this.s.editorState.markDirty();
                    
                    this.s.selectedNodeId = newNode.id;
                    this.s.selectedHandle = null;
                    this.s.editorUI?.updateNodeSelection(this.s.selectedNodeId, this.s.editorState.centerPath); this.s.refreshSeamOverrideUI();
                    this.s.updateNodeWidthControl();
                    
                    this.s.currentTool = 'select';
                    this.s.editorUI?.setActiveTool('select');
                    
                    return;
                }
            }
        }
        
        const node = this.s.editorPath.addNode(x, y, 'corner');
        this.s.editorState.addNode(node);
        this.s.selectedNodeId = node.id;
        this.s.isCreatingNode = true;
        this.s.isDragging = true;
    }


    handlePenToolDrag(dx: number, dy: number): void {
        if (!this.s.editorState || !this.s.editorPath || !this.s.selectedNodeId) return;
        
        const node = this.s.editorState.centerPath.find(n => n.id === this.s.selectedNodeId);
        if (node) {
            node.type = 'smooth';
            const handleOut = { x: dx, y: dy };
            this.s.editorPath.updateHandle(this.s.selectedNodeId, 'out', handleOut, true);
            this.s.editorState.markDirty();
        }
    }


    handleSelectToolDown(x: number, y: number): void {
        if (!this.s.editorState || !this.s.editorPath) return;

        const handleHit = this.s.editorPath.hitTestHandle({ x, y }, 10);
        if (handleHit) {
            this.s.selectedHandle = handleHit;
            this.s.selectedNodeId = handleHit.nodeId;
            // Handle drag doesn't affect multi-selection.
            this.s.isDragging = true;
            this.s.updateEditorUI();
            return;
        }

        const nodeId = this.s.editorPath.hitTestNode({ x, y }, 15);
        if (!nodeId) {
            // 10.2 — try a decoration hit-test before falling through to marquee.
            const decoId = this.hitTestDecoration(x, y);
            if (decoId) {
                this.s.selectedDecorationId = decoId;
                this.s.selectedTerrainFeatureId = null;
                this.s.selectedTerrainFeatureIds = new Set();
                this.s.updateMountainEditUI();
                this.s.selectedNodeId = null;
                this.s.selectedNodeIds = new Set();
                this.s.selectedHandle = null;
                this.s.isDragging = true;
                this.s.groupDragLastWorld = { x, y };
                return;
            }
            // E15 / 15.5 — terrain feature (mountain) hit-test. Shift toggles
            // membership in the selection set; plain click replaces unless the
            // mountain was already in the set (then keep set, just set primary
            // so the user can drag the whole group).
            const mtnId = this.hitTestTerrainFeature(x, y);
            if (mtnId) {
                this.s.selectedDecorationId = null;
                this.s.selectedNodeId = null;
                this.s.selectedNodeIds = new Set();
                this.s.selectedHandle = null;
                if (this.s.modifierKeys.shift) {
                    if (this.s.selectedTerrainFeatureIds.has(mtnId)) {
                        this.s.selectedTerrainFeatureIds.delete(mtnId);
                        if (this.s.selectedTerrainFeatureId === mtnId) {
                            this.s.selectedTerrainFeatureId = this.s.selectedTerrainFeatureIds.values().next().value ?? null;
                        }
                    } else {
                        this.s.selectedTerrainFeatureIds.add(mtnId);
                        this.s.selectedTerrainFeatureId = mtnId;
                    }
                } else if (this.s.selectedTerrainFeatureIds.has(mtnId)) {
                    this.s.selectedTerrainFeatureId = mtnId;
                } else {
                    this.s.selectedTerrainFeatureIds = new Set([mtnId]);
                    this.s.selectedTerrainFeatureId = mtnId;
                }
                const f = this.s.editorState.terrainFeatures.find(t => t.id === this.s.selectedTerrainFeatureId);
                if (f && this.s.selectedTerrainFeatureIds.size > 0) {
                    const partners = new Map<string, { x: number; y: number; r: number }>();
                    for (const id of this.s.selectedTerrainFeatureIds) {
                        const p = this.s.editorState.terrainFeatures.find(t => t.id === id);
                        if (p) partners.set(id, { x: p.x, y: p.y, r: featureFootprintRadius(p) });
                    }
                    this.s.mountainDragAnchor = {
                        offsetX: x - f.x,
                        offsetY: y - f.y,
                        originX: f.x,
                        originY: f.y,
                        originRadius: featureFootprintRadius(f),
                        partners,
                    };
                    this.s.isDragging = true;
                }
                this.s.updateMountainEditUI();
                return;
            }
        }
        if (nodeId) {
            // 9.1 — locked layers ignore clicks (selection passes through).
            const hitNode = this.s.editorState.centerPath.find(n => n.id === nodeId);
            const hitLayer = hitNode?.layer ?? 0;
            if (this.s.layerPanel?.getEffectiveState(hitLayer).locked) {
                // Treat as empty-space click for marquee behaviour.
                this.s.marqueeDrag = { fromWorld: { x, y }, toWorld: { x, y }, additive: this.s.modifierKeys.shift };
                this.s.isDragging = true;
                return;
            }
            // Clicking a node clears any decoration / terrain selection.
            this.s.selectedDecorationId = null;
            this.s.selectedTerrainFeatureId = null;
            this.s.selectedTerrainFeatureIds = new Set();
            this.s.updateMountainEditUI();
            this.s.selectedHandle = null;
            if (this.s.modifierKeys.shift) {
                this.s.selectedNodeIds = toggleSelection(this.s.selectedNodeIds, nodeId);
                this.s.selectedNodeId = this.s.selectedNodeIds.has(nodeId) ? nodeId : (this.s.selectedNodeIds.values().next().value ?? null);
            } else if (!this.s.selectedNodeIds.has(nodeId)) {
                // Plain click on an unselected node: replace selection.
                this.s.selectedNodeIds = new Set([nodeId]);
                this.s.selectedNodeId = nodeId;
            } else {
                // Plain click on an already-selected node: keep selection, set primary.
                this.s.selectedNodeId = nodeId;
            }
            this.s.isDragging = true;
            this.s.groupDragLastWorld = { x, y };
            this.s.updateEditorUI();
            this.s.updateNodeWidthControl();
            return;
        }

        // Empty space: start marquee unless shift (additive empty click is a no-op).
        this.s.marqueeDrag = { fromWorld: { x, y }, toWorld: { x, y }, additive: this.s.modifierKeys.shift };
        this.s.isDragging = true;
        if (!this.s.modifierKeys.shift) {
            this.s.selectedNodeIds = new Set();
            this.s.selectedNodeId = null;
            this.s.selectedHandle = null;
            this.s.selectedDecorationId = null;
            this.s.selectedTerrainFeatureId = null;
            this.s.selectedTerrainFeatureIds = new Set();
        }
        this.s.updateEditorUI();
        this.s.updateNodeWidthControl();
        this.s.updateMountainEditUI();
    }


    handleSelectToolDrag(worldX: number, worldY: number, dx: number, dy: number): void {
        if (!this.s.editorState || !this.s.editorPath) return;

        // Live marquee update — render() reads this to draw the rect.
        if (this.s.marqueeDrag) {
            this.s.marqueeDrag.toWorld = { x: worldX, y: worldY };
            return;
        }

        // E15 / 15.5 — selected mountain(s): plain drag = move every
        // selected mountain by the same world delta. Shift+drag = scale
        // every selected mountain by the same ratio (anchor radius
        // grows/shrinks to match cursor distance from anchor center;
        // partners scale by the resulting ratio around their own
        // origins).
        if (this.s.selectedTerrainFeatureId && this.s.mountainDragAnchor) {
            const anchor = this.s.mountainDragAnchor;
            const features = this.s.editorState.terrainFeatures;
            // P038 — alt+drag scales (was shift+drag, which doubled with
            // the shift+click multi-select toggle in handleSelectToolDown
            // and caused phantom selection changes during resize).
            if (this.s.modifierKeys.alt) {
                // Scale: clamp anchor to a sane minimum so it stays findable.
                const r = Math.max(20, Math.hypot(worldX - anchor.originX, worldY - anchor.originY));
                const ratio = r / Math.max(1, anchor.originRadius);
                for (const [id, p] of anchor.partners) {
                    const f = features.find(t => t.id === id);
                    if (!f) continue;
                    // E45.4 — scale writes to the kind's size field
                    // (model footprintRadius = scale/2 ⇒ scale = 2r).
                    if (f.kind === 'model') f.scale = Math.max(20, p.r * ratio) * 2;
                    else f.baseRadius = Math.max(20, p.r * ratio);
                }
            } else {
                // Move: derive delta from anchor's original pose + click offset.
                const ax = worldX - anchor.offsetX;
                const ay = worldY - anchor.offsetY;
                const dxw = ax - anchor.originX;
                const dyw = ay - anchor.originY;
                for (const [id, p] of anchor.partners) {
                    const f = features.find(t => t.id === id);
                    if (f) { f.x = p.x + dxw; f.y = p.y + dyw; }
                }
            }
            this.s.editorState.markDirty();
            this.s.rerenderRequested = true;
            return;
        }

        // 10.2 — selected decoration: drag moves it; R+drag rotates around
        // its centre; S+drag uniformly scales it.
        if (this.s.selectedDecorationId) {
            const d = this.s.editorState.decorations.find(x => x.id === this.s.selectedDecorationId);
            if (d) {
                if (this.s.modifierKeys.alt && this.s.groupDragLastWorld) {
                    // alt (option) + drag: rotate around the decoration center.
                    const a0 = Math.atan2(this.s.groupDragLastWorld.y - d.y, this.s.groupDragLastWorld.x - d.x);
                    const a1 = Math.atan2(worldY - d.y, worldX - d.x);
                    d.rotation = (d.rotation ?? 0) + (a1 - a0);
                    this.s.editorState.markDirty();
                    this.s.groupDragLastWorld = { x: worldX, y: worldY };
                } else if (this.s.modifierKeys.shift && this.s.groupDragLastWorld) {
                    // shift+drag: uniform scale by radial distance ratio.
                    const r0 = Math.hypot(this.s.groupDragLastWorld.x - d.x, this.s.groupDragLastWorld.y - d.y);
                    const r1 = Math.hypot(worldX - d.x, worldY - d.y);
                    if (r0 > 0.01) {
                        const factor = r1 / r0;
                        d.scale = Math.max(0.1, Math.min(5, (d.scale ?? 1) * factor));
                        this.s.editorState.markDirty();
                    }
                    this.s.groupDragLastWorld = { x: worldX, y: worldY };
                } else {
                    d.x = worldX;
                    d.y = worldY;
                    this.s.editorState.markDirty();
                }
                return;
            }
        }

        if (this.s.selectedHandle) {
            let handleVector = { x: dx, y: dy };

            if (this.s.modifierKeys.shift) {
                const angle = Math.atan2(handleVector.y, handleVector.x);
                const constrainedAngle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
                const magnitude = Math.sqrt(handleVector.x * handleVector.x + handleVector.y * handleVector.y);
                handleVector = {
                    x: Math.cos(constrainedAngle) * magnitude,
                    y: Math.sin(constrainedAngle) * magnitude
                };
            }

            const mirrorSymmetric = !this.s.modifierKeys.alt;
            this.s.editorPath.updateHandle(this.s.selectedHandle.nodeId, this.s.selectedHandle.handle, handleVector, mirrorSymmetric);
            this.s.editorState.markDirty();
        } else if (this.s.selectedNodeIds.size > 1 && this.s.groupDragLastWorld) {
            // Group drag: move every selected node by the delta from the last frame.
            const stepDx = worldX - this.s.groupDragLastWorld.x;
            const stepDy = worldY - this.s.groupDragLastWorld.y;
            for (const id of this.s.selectedNodeIds) {
                const node = this.s.editorState.centerPath.find(n => n.id === id);
                if (node) {
                    this.s.editorState.updateNode(id, { x: node.x + stepDx, y: node.y + stepDy });
                }
            }
            this.s.groupDragLastWorld = { x: worldX, y: worldY };
        } else if (this.s.selectedNodeId) {
            this.s.editorState.updateNode(this.s.selectedNodeId, { x: worldX, y: worldY });
            this.s.groupDragLastWorld = { x: worldX, y: worldY };
        }
    }


    handleFinishTool(x: number, y: number): void {
        if (!this.s.editorState || !this.s.editorPath) return;
        
        const closest = this.s.editorPath.getClosestPoint({ x, y });
        if (closest) {
            const normal = this.s.editorPath.getNormalAt(closest.t);
            if (normal) {
                const halfWidth = this.s.editorState.defaultWidth / 2;
                const finishLine = {
                    a: {
                        x: closest.point.x - normal.x * halfWidth,
                        y: closest.point.y - normal.y * halfWidth
                    },
                    b: {
                        x: closest.point.x + normal.x * halfWidth,
                        y: closest.point.y + normal.y * halfWidth
                    }
                };
                this.s.editorState.setFinishLine(finishLine);
            }
        }
    }


    handleDecorTool(worldX: number, worldY: number): void {
        if (!this.s.editorState) return;
        const sprite = this.s.pickedSprite?.src ?? 'assets/decor/palm.svg';
        const scale = this.s.pickedSprite?.defaultScale ?? 1;
        const decoration = {
            id: 'd_' + Math.random().toString(36).slice(2, 11),
            sprite,
            x: worldX,
            y: worldY,
            scale,
            rotation: 0,
            aboveLayer: 1,
        };
        this.s.editorState.addDecoration(decoration);
        this.s.selectedDecorationId = decoration.id;
    }


    hitTestTerrainFeature(worldX: number, worldY: number): string | null {
        if (!this.s.editorState) return null;
        // Iterate in reverse so the most recently placed feature wins.
        for (let i = this.s.editorState.terrainFeatures.length - 1; i >= 0; i--) {
            const f = this.s.editorState.terrainFeatures[i];
            if (f.kind === 'model') {
                // P129 — a model is one discrete object: clicking anywhere
                // on its visible silhouette selects it (point-in-polygon
                // over the sliced shape). The small center-disc target
                // used for mountains made the outer half of the footprint
                // un-grabbable, which read as "can't move/modify".
                if (pointInModelFeature(f, worldX, worldY)) return f.id;
                continue;
            }
            // SMALL hit target around the peak — clicking anywhere within
            // ~30% of the base radius selects the mountain. The rest of
            // the visible footprint stays available for marquee selection
            // (otherwise 20 large mountains would block every empty-space
            // click). Y is squashed by 0.7 to match the preview ellipse.
            const r = featureFootprintRadius(f);
            const hitR = Math.min(r * 0.3, 80);
            const dx = worldX - f.x;
            const dy = (worldY - f.y) / 0.7;
            if (dx * dx + dy * dy <= hitR * hitR) return f.id;
        }
        return null;
    }


    hitTestDecoration(worldX: number, worldY: number, radius: number = 32): string | null {
        if (!this.s.editorState) return null;
        // Iterate in reverse so the most recently placed decoration wins.
        for (let i = this.s.editorState.decorations.length - 1; i >= 0; i--) {
            const d = this.s.editorState.decorations[i];
            const dx = d.x - worldX;
            const dy = d.y - worldY;
            const r = radius * (d.scale ?? 1);
            if (dx * dx + dy * dy <= r * r) return d.id;
        }
        return null;
    }


    updateCanvasCursor(world: { x: number; y: number }, e: MouseEvent): void {
        if (!this.s.editorCanvas || !this.s.editorState) return;
        let cursor = 'default';
        if (this.s.currentTool === 'select') {
            if (this.s.marqueeDrag) {
                cursor = 'crosshair';
            } else if (this.s.isDragging) {
                cursor = 'grabbing';
            } else {
                const hoveredDeco = this.hitTestDecoration(world.x, world.y);
                const hoveredMtn = hoveredDeco ? null : this.hitTestTerrainFeature(world.x, world.y);
                if (hoveredDeco) {
                    if (e.altKey) cursor = 'crosshair';      // rotate
                    else if (e.shiftKey) cursor = 'ew-resize'; // scale
                    else cursor = 'grab';
                } else if (hoveredMtn) {
                    // Selected mountain hover shows the drag affordance;
                    // unselected just shows a pointer. Any mountain in the
                    // selection counts (not just the primary) — dragging
                    // one moves/scales the whole group. P038 — alt+drag
                    // scales (shift was conflicting with multi-select).
                    if (this.s.selectedTerrainFeatureIds.has(hoveredMtn)) {
                        cursor = e.altKey ? 'ew-resize' : 'move';
                    } else {
                        cursor = 'pointer';
                    }
                } else if (this.s.editorPath?.hitTestNode(world, 15)) {
                    cursor = 'grab';
                }
            }
        } else if (this.s.currentTool === 'pen') {
            cursor = 'crosshair';
        } else if (this.s.currentTool === 'decor') {
            cursor = this.s.pickedSprite ? 'copy' : 'help';
        } else if (this.s.currentTool === 'brush') {
            cursor = this.s.pickedSprite ? 'crosshair' : 'help';
        } else if (this.s.currentTool === 'finish') {
            cursor = 'crosshair';
        } else if (this.s.currentTool === 'mountain') {
            cursor = 'cell';
        }
        if (this.s.editorCanvas.style.cursor !== cursor) {
            this.s.editorCanvas.style.cursor = cursor;
        }
    }

}
