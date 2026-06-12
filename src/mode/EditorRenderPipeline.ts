/**
 * E37.2 — EditorManager render pipeline — extracted verbatim from
 * EditorManager. Owns the per-frame draw + every helper draw call
 * (layered scene, mountain halos / ghost, brush ghost, decorations,
 * grid, marquee, segmented centerline, bounds preview, centerline
 * nodes, finish line, scale anchor, zoom HUD, depth HUD, cross-section
 * diagram, preview hint). Pure code move (E37.2); behaviour unchanged.
 * `this.field` calls route to `this.s.field` (typed-`any` back-ref
 * to EditorManager).
 */
import { EDITOR_TO_WORLD_SCALE } from '../config/Scale';
import type { TrackRegion } from '../editor/EditorState';
import { chunkByLayer } from '../editor/LayerChunker';
import { computeMountainBlobs } from '../editor/mountainMetaball';
import { layerFill, layerStroke, layerSwatch } from '../editor/layerPalette';
import { readDepthAt, formatDepthReadout, layersPresentAtX } from '../editor/depthLookup';
import { computeBrushStamps } from '../editor/brushTool';
import type { EditorManager } from './EditorManager';

// Pulled across from EditorManager (was a private static there).
const LAYER_LIFT_PX = 40;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EM = any;

export class EditorRenderPipeline {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private em: any) {}

    private get s(): EM {
        return this.em as unknown as EM;
    }

    render(): void {
        if (!this.s.editorCtx || !this.s.editorViewport || !this.s.editorState) return;

        // 9.1 — keep the layer panel in sync with the centerline.
        this.s.syncLayerPanel();

        // E21 — mirror the runtime day cycle into the slider every
        // frame so the slider tracks the moving sun while auto.
        const dc = this.s.config.callbacks?.getTimeOfDay?.();
        if (dc && this.s.editorUI) this.s.editorUI.setDayCycle(dc.t, dc.auto);

        // Clear canvas
        this.s.editorCtx.setTransform(1, 0, 0, 1, 0, 0);
        this.s.editorCtx.fillStyle = '#1a1a1a';
        this.s.editorCtx.fillRect(0, 0, this.s.editorCanvas!.width, this.s.editorCanvas!.height);

        // Apply viewport transform
        this.s.editorViewport.applyTransform(this.s.editorCtx);

        // Draw grid
        this.drawGrid();

        // P030 — full layer-aware editor compositing. One walk over the
        // used layers (low to high) painting CHUNK regions then MOUNTAIN
        // rings at each L, matching compositeTrack's runtime order. A
        // ring at L=2 sits on top of a chunk at L=2; rings at L<2 are
        // covered by the L=2 chunk. Replaces the old "ghost preview +
        // terrain preview, each painted as a single all-or-nothing
        // pass" that always put mountains on top regardless of layer.
        this.drawLayeredScene();

        // Centerline nodes, finish line, decorations — authoring
        // overlays. Always painted on top so the author can always see
        // / click them. Mountain selection halos also live here.
        this.drawCenterlineNodes();
        this.drawFinishLine();
        this.drawDecorations();
        this.drawMountainSelectionHalos();

        // 8.4 — scale anchor: a 1:1 car silhouette at the cursor.
        if (this.s.showScaleAnchor && this.s.cursorWorld) {
            this.drawScaleAnchorCar(this.s.cursorWorld.x, this.s.cursorWorld.y);
        }

        // 8.3 — marquee rect (drawn last so it overlays geometry).
        if (this.s.marqueeDrag) {
            this.drawMarquee();
        }

        // 10.3 — brush ghost preview while dragging.
        if (this.s.brushDragPath && this.s.brushDragPath.length > 0) {
            this.drawBrushGhost();
        }

        // E15 — mountain ghost preview while dragging.
        if (this.s.mountainDragPath && this.s.mountainDragPath.length > 0) {
            this.drawMountainGhost();
        }

        // Reset transform for UI
        this.s.editorViewport.resetTransform(this.s.editorCtx);

        // 8.4 — zoom HUD bottom-right.
        this.drawZoomHUD();
        // 9.3 — cursor depth HUD just above the zoom HUD.
        if (this.s.showDepthHUD) this.drawDepthHUD();
        // 9.4 — cross-section diagram in the bottom-left corner.
        if (this.s.showCrossSection) this.drawCrossSectionDiagram();
        // 10.4 — preview-mode hint bar centered at the bottom.
        if (this.s.previewMode) this.drawPreviewHint();
    }


    drawLayeredScene(): void {
        if (!this.s.editorCtx || !this.s.editorState || !this.s.editorViewport) return;
        const ctx = this.s.editorCtx;
        const state = this.s.editorState;

        // 1. Compute chunk regions if the track has any layered nodes.
        const hasLayered = state.centerPath.some(n => (n.layer ?? 0) !== 0);
        let chunkedRegions: TrackRegion[] = [];
        let autoTransitions: import('../editor/EditorState').LayerTransition[] = [];
        if (hasLayered && state.centerPath.length >= 2 && this.s.editorPath) {
            this.s.editorPath.setNodes(state.centerPath);
            const samples = this.s.editorPath.resampleWithParams(state.resampleN);
            if (samples.length >= 2) {
                const widthSeries = samples.map((_, i) => {
                    const idx = Math.min(state.widthProfile.length - 1, i);
                    return state.widthProfile[idx] ?? 1;
                });
                const result = chunkByLayer({
                    centerPath: state.centerPath,
                    samples,
                    defaultWidth: state.defaultWidth,
                    widthProfile: widthSeries,
                    seamOverrides: state.seamOverrides,
                    nodeArcLengthFractions: this.s.editorPath.getNodeArcLengthFractions(),
                });
                chunkedRegions = result.extraRegions;
                autoTransitions = result.autoTransitions;
            }
        }
        // Keep `lastChunkedRegions` in sync so depth HUD + cross-section
        // diagram + chunked-import wiring (which read it) stay accurate.
        this.s.lastChunkedRegions = chunkedRegions;

        // 2. Bucket renderables by layer. P037: mountains render as
        // metaball blobs (cached; rebake when EditorState has mutated).
        if (state.updatedAt !== this.s.mountainBlobsBakedAt) {
            this.s.mountainBlobsCache = computeMountainBlobs(state.terrainFeatures);
            this.s.mountainBlobsBakedAt = state.updatedAt;
        }
        const blobsByLayer = this.s.mountainBlobsCache;
        const regionsByLayer = new Map<number, TrackRegion[]>();
        for (const region of chunkedRegions) {
            let arr = regionsByLayer.get(region.layer);
            if (!arr) { arr = []; regionsByLayer.set(region.layer, arr); }
            arr.push(region);
        }

        // Ramps painted at their LOW-side layer (= the from-layer
        // when going up, = the to-layer when coming down). This
        // matches the runtime's compositing order: the ramp surface
        // visually rises from the low side, and at the low layer's
        // paint pass the ramp area is filled (then the high-layer
        // chunk paints OVER the ramp at its higher parallax). A bit
        // imprecise vs. the runtime's tilted warp but it makes the
        // ramp clearly visible in the editor + reads like a road.
        const rampsByLowLayer = new Map<number, typeof autoTransitions>();
        for (const t of autoTransitions) {
            const lo = Math.min(t.fromLayer, t.toLayer);
            let arr = rampsByLowLayer.get(lo);
            if (!arr) { arr = []; rampsByLowLayer.set(lo, arr); }
            arr.push(t);
        }

        // 3. Sorted layer list (union of blob + region + ramp layers).
        const layerSet = new Set<number>();
        for (const L of blobsByLayer.keys()) layerSet.add(L);
        for (const L of regionsByLayer.keys()) layerSet.add(L);
        for (const L of rampsByLowLayer.keys()) layerSet.add(L);
        const layers = [...layerSet].sort((a, b) => a - b);

        const scale = this.s.editorViewport.getTransform().scale;
        const liftWorld = this.s.previewMode ? LAYER_LIFT_PX / scale : 0;

        // 4. Per-layer walk.
        for (const L of layers) {
            // 4a. Chunk regions at L — match drawChunkedRibbonPreview's
            // styling (preview-mode drop shadow + lift translate, fill
            // by layerFill, optional open-polyline strokes).
            for (const region of regionsByLayer.get(L) ?? []) {
                const eff = this.s.layerPanel?.getEffectiveState(region.layer);
                if (eff && !eff.visible) continue;
                const opacity = eff?.opacity ?? 1;
                const fill = layerFill(region.layer, 0.18 * opacity);
                const stroke = layerStroke(region.layer);
                const ring = region.boundaries[0];
                if (!ring || ring.length < 3) continue;
                if (this.s.previewMode && region.layer > 0) {
                    ctx.save();
                    ctx.fillStyle = 'rgba(0,0,0,0.25)';
                    ctx.beginPath();
                    ctx.moveTo(ring[0][0], ring[0][1]);
                    for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
                    ctx.closePath();
                    ctx.fill();
                    ctx.restore();
                }
                ctx.save();
                if (this.s.previewMode) ctx.translate(0, -region.layer * liftWorld);
                ctx.fillStyle = fill;
                ctx.beginPath();
                ctx.moveTo(ring[0][0], ring[0][1]);
                for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
                ctx.closePath();
                ctx.fill();
                const strokes = region.strokes;
                if (strokes) {
                    ctx.strokeStyle = stroke;
                    ctx.lineWidth = 1.5;
                    for (const line of strokes) {
                        if (line.length < 2) continue;
                        ctx.beginPath();
                        ctx.moveTo(line[0][0], line[0][1]);
                        for (let i = 1; i < line.length; i++) ctx.lineTo(line[i][0], line[i][1]);
                        ctx.stroke();
                    }
                }
                ctx.restore();
            }

            // 4a-bis. Ramp polygons whose low side == L. After E40
            // the chunker ends each chunk EXACTLY at the ramp's near
            // edge (no overlap), so without this fill there's a
            // visible gap in the editor between the two adjacent
            // chunks. Paint each ramp with a faint stripe pattern
            // (diagonal gradient from low-layer fill to high-layer
            // fill) so it reads as a transition AND so the author
            // can see the seam polygon they've authored.
            for (const ramp of rampsByLowLayer.get(L) ?? []) {
                const lo = Math.min(ramp.fromLayer, ramp.toLayer);
                const hi = Math.max(ramp.fromLayer, ramp.toLayer);
                const effLo = this.s.layerPanel?.getEffectiveState(lo);
                const effHi = this.s.layerPanel?.getEffectiveState(hi);
                // Skip only if BOTH adjacent layers are hidden.
                if (effLo && !effLo.visible && effHi && !effHi.visible) continue;
                const op = (effLo?.opacity ?? 1);
                const fillLo = layerFill(lo, 0.22 * op);
                const fillHi = layerFill(hi, 0.22 * op);
                const strokeHi = layerStroke(hi);
                const p = ramp.polygon;
                if (p.length < 4) continue;
                ctx.save();
                if (this.s.previewMode) ctx.translate(0, -lo * liftWorld);
                // Gradient from low-side mid (v0-v3 midpoint) to
                // high-side mid (v1-v2 midpoint).
                const loMid = { x: (p[0][0] + p[3][0]) * 0.5, y: (p[0][1] + p[3][1]) * 0.5 };
                const hiMid = { x: (p[1][0] + p[2][0]) * 0.5, y: (p[1][1] + p[2][1]) * 0.5 };
                const grad = ctx.createLinearGradient(loMid.x, loMid.y, hiMid.x, hiMid.y);
                grad.addColorStop(0, fillLo);
                grad.addColorStop(1, fillHi);
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.moveTo(p[0][0], p[0][1]);
                for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
                ctx.closePath();
                ctx.fill();
                // Stroke the high-side edge so the seam-end is visible.
                ctx.strokeStyle = strokeHi;
                ctx.lineWidth = 1.5;
                ctx.setLineDash([6, 4]);
                ctx.beginPath();
                ctx.moveTo(p[1][0], p[1][1]);
                ctx.lineTo(p[2][0], p[2][1]);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.restore();
            }

            // 4b. Mountain metaball blobs at L. Paint AFTER chunks at
            // the same L (matches WorldRenderer.compositeTrack: per L
            // iteration, surface[L] paints first, then the mountain
            // shapes). Each blob is a closed polygon from marching
            // squares (P037 — replaces per-ring ellipse rendering).
            for (const blob of blobsByLayer.get(L) ?? []) {
                const poly = blob.polygon;
                if (poly.length < 3) continue;
                ctx.beginPath();
                ctx.moveTo(poly[0][0], poly[0][1]);
                for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
                ctx.closePath();
                // E45.3 — opposite-wound hole subpaths carve under the
                // nonzero fill rule (model features only).
                if (blob.holes) {
                    for (const hole of blob.holes) {
                        if (hole.length < 3) continue;
                        ctx.moveTo(hole[0][0], hole[0][1]);
                        for (let i = 1; i < hole.length; i++) ctx.lineTo(hole[i][0], hole[i][1]);
                        ctx.closePath();
                    }
                }
                ctx.fillStyle = blob.fillCss;
                ctx.fill();
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = blob.strokeCss;
                ctx.stroke();
            }
        }

        // 5. Flat-track fallback: paint the segmented centerline + the
        // legacy outer/inner bounds preview as an L=0 authoring overlay.
        // (For layered tracks the chunk regions above already replace
        // this; the segmented centerline only helps when there are no
        // chunks.)
        if (!hasLayered && state.centerPath.length >= 2 && this.s.boundsGenerator) {
            const preview = this.s.boundsGenerator.generateGhostPreview(state);
            this.drawSegmentedCenterline();
            this.drawBoundsPreview(preview.outer, 'rgba(255, 255, 255, 0.5)');
            this.drawBoundsPreview(preview.inner, 'rgba(255, 255, 255, 0.5)');
        }
    }


    drawMountainSelectionHalos(): void {
        if (!this.s.editorCtx || !this.s.editorState) return;
        if (this.s.selectedTerrainFeatureIds.size === 0) return;
        const ctx = this.s.editorCtx;
        for (const f of this.s.editorState.terrainFeatures) {
            if (f.kind !== 'mountain') continue;
            if (!this.s.selectedTerrainFeatureIds.has(f.id)) continue;
            const isPrimary = f.id === this.s.selectedTerrainFeatureId;
            ctx.beginPath();
            ctx.ellipse(f.x, f.y, f.baseRadius * 1.05, f.baseRadius * 0.7 * 1.05, 0, 0, Math.PI * 2);
            ctx.lineWidth = isPrimary ? 3 : 2;
            ctx.strokeStyle = isPrimary ? 'rgba(120, 200, 255, 0.95)' : 'rgba(120, 200, 255, 0.7)';
            ctx.setLineDash([8, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }


    drawMountainGhost(): void {
        if (!this.s.editorCtx || !this.s.mountainDragPath) return;
        const ctx = this.s.editorCtx;
        const s = this.s.mountainSettings;
        const stamps = this.s.mountainsFromPath(this.s.mountainDragPath);
        ctx.save();
        ctx.globalAlpha = 0.5;
        for (const f of stamps) {
            ctx.beginPath();
            ctx.ellipse(f.x, f.y, s.baseRadius, s.baseRadius * 0.7, 0, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(140, 100, 70, 0.4)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = 'rgba(255,255,255,0.6)';
            ctx.stroke();
        }
        ctx.restore();
    }


    drawPreviewHint(): void {
        if (!this.s.editorCtx) return;
        const ctx = this.s.editorCtx;
        const w = this.s.editorCanvas!.width;
        const h = this.s.editorCanvas!.height;
        const text = '2.5D PREVIEW — editing disabled · Tab to return';
        ctx.save();
        ctx.font = '12px monospace';
        const textWidth = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(255, 207, 102, 0.92)';
        ctx.fillRect((w - textWidth) / 2 - 10, h - 30, textWidth + 20, 22);
        ctx.fillStyle = '#1a1a1a';
        ctx.fillText(text, (w - textWidth) / 2, h - 14);
        ctx.restore();
    }


    drawCrossSectionDiagram(): void {
        if (!this.s.editorCtx || !this.s.cursorWorld || !this.s.editorState) return;
        const ctx = this.s.editorCtx;
        const h = this.s.editorCanvas!.height;
        const panelW = 200;
        const panelH = 130;
        const left = 10;
        const top = h - panelH - 10;
        ctx.save();
        ctx.fillStyle = 'rgba(20,20,20,0.92)';
        ctx.fillRect(left, top, panelW, panelH);
        ctx.strokeStyle = 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 1;
        ctx.strokeRect(left, top, panelW, panelH);
        ctx.font = '10px monospace';
        ctx.fillStyle = '#ffcf66';
        ctx.fillText(`Cross-section @ X=${Math.round(this.s.cursorWorld.x)}`, left + 8, top + 14);

        const layers = this.s.usedLayers();
        const present = new Set(layersPresentAtX(this.s.cursorWorld.x, this.s.lastChunkedRegions));
        // Determine the cursor's current layer (top of stack, like the HUD).
        const stack = readDepthAt(this.s.cursorWorld, this.s.lastChunkedRegions, this.s.editorState.decorations);
        const youHere = stack.layersAtCursor[stack.layersAtCursor.length - 1] ?? null;

        const bandTop = top + 24;
        const bandArea = panelH - 32;
        const bandHeight = Math.max(10, bandArea / Math.max(1, layers.length));
        // Render bands bottom-up so L0 sits at the bottom of the panel.
        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            const y = bandTop + bandArea - (i + 1) * bandHeight;
            const isPresent = present.has(layer);
            ctx.fillStyle = isPresent ? layerFill(layer, 0.45) : 'rgba(40,40,40,0.55)';
            ctx.fillRect(left + 36, y, panelW - 44, bandHeight - 2);
            ctx.fillStyle = '#e0e0e0';
            ctx.fillText(`L${layer}`, left + 8, y + bandHeight / 2 + 4);
            if (youHere === layer) {
                ctx.fillStyle = '#ff6a3d';
                ctx.fillText('▶', left + 24, y + bandHeight / 2 + 4);
            }
            // Decoration ticks: each decoration whose x is within 10 world units of cursor X.
            for (const d of this.s.editorState.decorations) {
                if (d.aboveLayer === layer && Math.abs(d.x - this.s.cursorWorld.x) < 10) {
                    ctx.fillStyle = '#a8e6a8';
                    ctx.fillRect(left + panelW - 14, y + 2, 4, bandHeight - 6);
                }
            }
        }
        ctx.restore();
    }


    drawDepthHUD(): void {
        if (!this.s.editorCtx || !this.s.cursorWorld || !this.s.editorState) return;
        const readout = readDepthAt(
            this.s.cursorWorld,
            this.s.lastChunkedRegions,
            this.s.editorState.decorations,
        );
        const text = formatDepthReadout(readout);
        const ctx = this.s.editorCtx;
        const w = this.s.editorCanvas!.width;
        const h = this.s.editorCanvas!.height;
        ctx.save();
        ctx.font = '11px monospace';
        const padding = 8;
        const textWidth = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(w - textWidth - padding * 3, h - 50, textWidth + padding * 2, 20);
        ctx.fillStyle = '#a8e6a8';
        ctx.fillText(text, w - textWidth - padding * 2, h - 36);
        ctx.restore();
    }


    drawBrushGhost(): void {
        if (!this.s.editorCtx || !this.s.brushDragPath) return;
        const stamps = computeBrushStamps(this.s.brushDragPath, this.s.brushSettings);
        const sprite = this.s.pickedSprite?.src ?? 'assets/decor/palm.svg';
        const img = this.s.getSpriteImage(sprite);
        const ctx = this.s.editorCtx;
        ctx.save();
        ctx.globalAlpha = 0.5;
        for (const s of stamps) {
            ctx.save();
            ctx.translate(s.x, s.y);
            ctx.rotate(s.rotation);
            const baseSize = 32 * s.scale;
            if (img && img.complete && img.naturalWidth > 0) {
                const w = baseSize;
                const aspect = img.naturalHeight / img.naturalWidth;
                ctx.drawImage(img, -w / 2, -w * aspect / 2, w, w * aspect);
            } else {
                ctx.fillStyle = 'rgba(168,230,168,0.6)';
                ctx.beginPath();
                ctx.arc(0, 0, baseSize / 2, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }
        ctx.restore();
    }


    drawMarquee(): void {
        if (!this.s.editorCtx || !this.s.marqueeDrag || !this.s.editorViewport) return;
        const { fromWorld, toWorld } = this.s.marqueeDrag;
        const x = Math.min(fromWorld.x, toWorld.x);
        const y = Math.min(fromWorld.y, toWorld.y);
        const w = Math.abs(toWorld.x - fromWorld.x);
        const h = Math.abs(toWorld.y - fromWorld.y);
        const ctx = this.s.editorCtx;
        const invScale = 1 / this.s.editorViewport.getTransform().scale;
        ctx.save();
        ctx.fillStyle = 'rgba(80, 160, 255, 0.10)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(80, 160, 255, 0.95)';
        ctx.lineWidth = 1 * invScale;
        ctx.setLineDash([4 * invScale, 4 * invScale]);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
    }


    drawScaleAnchorCar(worldX: number, worldY: number): void {
        if (!this.s.editorCtx) return;
        // Default car footprint in WORLD units; the editor draws in editor
        // units, so divide by EDITOR_TO_WORLD_SCALE to land at 1:1 visually.
        const s = this.s.config.configScale.EDITOR_TO_WORLD_SCALE;
        const carW = 14 / s; // ~14 world units wide ≈ default car
        const carL = 26 / s; // ~26 world units long
        const ctx = this.s.editorCtx;
        ctx.save();
        ctx.translate(worldX, worldY);
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = '#ff6a3d';
        ctx.fillRect(-carL / 2, -carW / 2, carL, carW);
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 0.5 / (this.s.editorViewport?.getTransform().scale ?? 1);
        ctx.strokeRect(-carL / 2, -carW / 2, carL, carW);
        ctx.restore();
    }


    drawZoomHUD(): void {
        if (!this.s.editorCtx || !this.s.editorViewport) return;
        const transform = this.s.editorViewport.getTransform();
        const ctx = this.s.editorCtx;
        const w = this.s.editorCanvas!.width;
        const h = this.s.editorCanvas!.height;
        const text = `zoom ${transform.scale.toFixed(2)}× · ${(1 / transform.scale).toFixed(2)} u/px${this.s.showScaleAnchor ? ' · 🚗 on' : ''}`;
        ctx.save();
        ctx.font = '11px monospace';
        const padding = 8;
        const textWidth = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(w - textWidth - padding * 3, h - 26, textWidth + padding * 2, 20);
        ctx.fillStyle = '#e0e0e0';
        ctx.fillText(text, w - textWidth - padding * 2, h - 12);
        ctx.restore();
    }


    drawDecorations(): void {
        if (!this.s.editorCtx || !this.s.editorState) return;
        const ctx = this.s.editorCtx;
        const scale = this.s.editorViewport?.getTransform().scale ?? 1;
        const liftWorld = this.s.previewMode ? LAYER_LIFT_PX / scale : 0;
        for (const d of this.s.editorState.decorations) {
            const eff = this.s.layerPanel?.getEffectiveState(d.aboveLayer);
            if (eff && !eff.visible) continue;
            const img = this.s.getSpriteImage(d.sprite);
            const isSelected = d.id === this.s.selectedDecorationId;
            ctx.save();
            ctx.translate(d.x, d.y - d.aboveLayer * liftWorld);
            if (d.rotation) ctx.rotate(d.rotation);
            const baseSize = 32 * (d.scale ?? 1);
            if (img && img.complete && img.naturalWidth > 0) {
                const w = baseSize;
                const aspect = img.naturalHeight / img.naturalWidth;
                ctx.drawImage(img, -w / 2, -w * aspect / 2, w, w * aspect);
            } else {
                // Placeholder while sprite loads.
                ctx.fillStyle = 'rgba(63,154,54,0.5)';
                ctx.beginPath();
                ctx.arc(0, 0, baseSize / 2, 0, Math.PI * 2);
                ctx.fill();
            }
            if (isSelected) {
                ctx.strokeStyle = '#ff6a3d';
                ctx.lineWidth = 2;
                ctx.strokeRect(-baseSize / 2 - 2, -baseSize / 2 - 2, baseSize + 4, baseSize + 4);
            }
            ctx.fillStyle = '#fff';
            ctx.font = '10px sans-serif';
            ctx.fillText(`L${d.aboveLayer}`, -10, baseSize / 2 + 12);
            ctx.restore();
        }
    }


    drawGrid(): void {
        if (!this.s.editorCtx || !this.s.editorViewport) return;
        
        const transform = this.s.editorViewport.getTransform();
        const gridSize = this.s.config.configScale.EDITOR_GRID_SIZE;
        const alpha = Math.min(0.3, transform.scale * 0.3);
        
        this.s.editorCtx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
        this.s.editorCtx.lineWidth = 1 / transform.scale;
        
        const startX = Math.floor(-transform.x / transform.scale / gridSize) * gridSize;
        const endX = Math.ceil((this.s.editorCanvas!.width - transform.x) / transform.scale / gridSize) * gridSize;
        const startY = Math.floor(-transform.y / transform.scale / gridSize) * gridSize;
        const endY = Math.ceil((this.s.editorCanvas!.height - transform.y) / transform.scale / gridSize) * gridSize;
        
        this.s.editorCtx.beginPath();
        for (let x = startX; x <= endX; x += gridSize) {
            this.s.editorCtx.moveTo(x, startY);
            this.s.editorCtx.lineTo(x, endY);
        }
        for (let y = startY; y <= endY; y += gridSize) {
            this.s.editorCtx.moveTo(startX, y);
            this.s.editorCtx.lineTo(endX, y);
        }
        this.s.editorCtx.stroke();
    }


    drawSegmentedCenterline(): void {
        if (!this.s.editorCtx || !this.s.editorState || !this.s.editorPath) return;
        const state = this.s.editorState;
        if (state.centerPath.length < 2) return;
        this.s.editorPath.setNodes(state.centerPath);
        const samples = this.s.editorPath.resampleWithParams(Math.min(state.resampleN, 128));
        if (samples.length < 2) return;
        const N = state.centerPath.length;
        const ctx = this.s.editorCtx;
        ctx.lineWidth = 2;
        // Walk consecutive samples and emit a stroke whenever the
        // source-node layer changes (batches same-layer runs to one path).
        let runStart = 0;
        const layerAt = (sFrac: number) => state.centerPath[Math.min(N - 1, Math.floor(sFrac * N))]?.layer ?? 0;
        let curLayer = layerAt(samples[0].sFrac);
        for (let i = 1; i <= samples.length; i++) {
            const nextLayer = i < samples.length ? layerAt(samples[i].sFrac) : -1;
            if (nextLayer !== curLayer || i === samples.length) {
                const eff = this.s.layerPanel?.getEffectiveState(curLayer);
                if (!eff || eff.visible) {
                    ctx.strokeStyle = layerStroke(curLayer, 0.85);
                    ctx.beginPath();
                    ctx.moveTo(samples[runStart].x, samples[runStart].y);
                    for (let j = runStart + 1; j < i; j++) ctx.lineTo(samples[j].x, samples[j].y);
                    if (i < samples.length) ctx.lineTo(samples[i].x, samples[i].y);
                    ctx.stroke();
                }
                runStart = i;
                curLayer = nextLayer;
            }
        }
    }


    drawBoundsPreview(bounds: number[][], color: string): void {
        if (!this.s.editorCtx || bounds.length < 2) return;
        
        this.s.editorCtx.strokeStyle = color;
        this.s.editorCtx.lineWidth = 1;
        this.s.editorCtx.beginPath();
        this.s.editorCtx.moveTo(bounds[0][0], bounds[0][1]);
        for (let i = 1; i < bounds.length; i++) {
            this.s.editorCtx.lineTo(bounds[i][0], bounds[i][1]);
        }
        this.s.editorCtx.closePath();
        this.s.editorCtx.stroke();
    }


    drawCenterlineNodes(): void {
        if (!this.s.editorCtx || !this.s.editorState || !this.s.editorViewport) return;
        
        const transform = this.s.editorViewport.getTransform();
        const nodeSize = 8 / transform.scale;
        const handleSize = 6 / transform.scale;
        
        // Draw handles first
        for (const node of this.s.editorState.centerPath) {
            const shouldShowHandles = this.s.currentTool !== 'select' || node.id === this.s.selectedNodeId;
            
            if (shouldShowHandles) {
                this.s.editorCtx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
                this.s.editorCtx.lineWidth = 1 / transform.scale;
                
                if (node.handleOut) {
                    const handlePos = { x: node.x + node.handleOut.x, y: node.y + node.handleOut.y };
                    
                    this.s.editorCtx.beginPath();
                    this.s.editorCtx.moveTo(node.x, node.y);
                    this.s.editorCtx.lineTo(handlePos.x, handlePos.y);
                    this.s.editorCtx.stroke();
                    
                    const isSelected = this.s.selectedHandle?.nodeId === node.id && this.s.selectedHandle?.handle === 'out';
                    this.s.editorCtx.fillStyle = isSelected ? 'rgba(255, 100, 100, 0.8)' : 'rgba(255, 255, 255, 0.8)';
                    this.s.editorCtx.beginPath();
                    this.s.editorCtx.arc(handlePos.x, handlePos.y, handleSize, 0, Math.PI * 2);
                    this.s.editorCtx.fill();
                }
                
                if (node.handleIn) {
                    const handlePos = { x: node.x + node.handleIn.x, y: node.y + node.handleIn.y };
                    
                    this.s.editorCtx.beginPath();
                    this.s.editorCtx.moveTo(node.x, node.y);
                    this.s.editorCtx.lineTo(handlePos.x, handlePos.y);
                    this.s.editorCtx.stroke();
                    
                    const isSelected = this.s.selectedHandle?.nodeId === node.id && this.s.selectedHandle?.handle === 'in';
                    this.s.editorCtx.fillStyle = isSelected ? 'rgba(255, 100, 100, 0.8)' : 'rgba(255, 255, 255, 0.8)';
                    this.s.editorCtx.beginPath();
                    this.s.editorCtx.arc(handlePos.x, handlePos.y, handleSize, 0, Math.PI * 2);
                    this.s.editorCtx.fill();
                }
            }
        }
        
        // Draw nodes on top
        for (const node of this.s.editorState.centerPath) {
            const nodeLayer = node.layer ?? 0;
            const eff = this.s.layerPanel?.getEffectiveState(nodeLayer);
            if (eff && !eff.visible) continue;
            const isSelected = node.id === this.s.selectedNodeId || this.s.selectedNodeIds.has(node.id);
            const isSmooth = node.type === 'smooth';

            // E07.5: tint by layer. Layer 0 keeps the original colour; higher
            // layers shift to distinct hues so the bridge is visually obvious.
            let fill = isSelected ? 'rgba(255, 100, 100, 0.9)' :
                       isSmooth ? 'rgba(100, 150, 255, 0.8)' : 'rgba(255, 255, 100, 0.8)';
            if (nodeLayer > 0 && !isSelected) {
                // Layer tint via palette helper (shared with chunked preview + panel).
                fill = layerSwatch(nodeLayer);
            }
            this.s.editorCtx.fillStyle = fill;

            this.s.editorCtx.beginPath();
            if (isSmooth) {
                this.s.editorCtx.arc(node.x, node.y, nodeSize, 0, Math.PI * 2);
            } else {
                this.s.editorCtx.rect(node.x - nodeSize, node.y - nodeSize, nodeSize * 2, nodeSize * 2);
            }
            this.s.editorCtx.fill();

            this.s.editorCtx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
            this.s.editorCtx.lineWidth = 2 / transform.scale;
            this.s.editorCtx.stroke();

            // Small layer label for non-zero layers
            if (nodeLayer > 0) {
                this.s.editorCtx.fillStyle = 'rgba(255,255,255,0.95)';
                this.s.editorCtx.font = `${12 / transform.scale}px sans-serif`;
                this.s.editorCtx.fillText(`L${nodeLayer}`, node.x + nodeSize + 2, node.y + nodeSize - 2);
            }
        }
    }


    drawFinishLine(): void {
        if (!this.s.editorCtx || !this.s.editorState?.finishLine) return;
        
        const line = this.s.editorState.finishLine;
        this.s.editorCtx.strokeStyle = 'rgba(0, 255, 0, 0.8)';
        this.s.editorCtx.lineWidth = 3;
        this.s.editorCtx.beginPath();
        this.s.editorCtx.moveTo(line.a.x, line.a.y);
        this.s.editorCtx.lineTo(line.b.x, line.b.y);
        this.s.editorCtx.stroke();
    }

}
