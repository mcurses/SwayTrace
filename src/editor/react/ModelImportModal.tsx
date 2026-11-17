/**
 * E45.4 — "Import 3D model" dialog.
 *
 * Loads a .glb/.gltf through the lazily-chunked ModelSlicer (three.js
 * loads on first open, never in the game bundle), re-slices ~200 ms
 * debounced on every parameter change, and shows a live stacked
 * preview rendered with the same polygon+color data the game will
 * draw. "Place" hands a finished SlicedModelFeature to EditorManager.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Button,
    Checkbox,
    Group,
    Loader,
    Modal,
    NumberInput,
    SegmentedControl,
    Stack,
    Text,
} from '@mantine/core';
import { SlicedModelFeature } from '../EditorState';
import { DEFAULT_SLICE_PARAMS, SliceParams, SliceResult } from '../slicer/sliceTypes';
import type { ModelSlicer } from '../slicer/ModelSlicer';
import { buildSlicedModelFeature } from '../slicer/featureBuild';
import { LabeledSlider, SketchColorPicker, toNum } from './inspectorWidgets';
import { tokens } from '../../ui/theme';

const PARAMS_STORAGE_KEY = 'swaytrace.modelImportParams.v1';
const SLICE_RESOLUTION = 256;
const DEBOUNCE_MS = 200;
/** Soft warning threshold for total stored contour vertices. */
const VERTEX_BUDGET = 6000;
/** Per-slice vertical lift in the preview, fakes the in-game stacking. */
const PREVIEW_LIFT_PX = 7;

export interface ModelImportSeed {
    params: Partial<SliceParams>;
    sourceName?: string;
}

interface ModelImportModalProps {
    opened: boolean;
    onClose: () => void;
    onPlace: (feature: SlicedModelFeature) => void;
    seed?: ModelImportSeed | null;
}

function loadStoredParams(): SliceParams {
    try {
        const raw = localStorage.getItem(PARAMS_STORAGE_KEY);
        if (raw) return { ...DEFAULT_SLICE_PARAMS, ...JSON.parse(raw) };
    } catch { /* corrupted storage → defaults */ }
    return { ...DEFAULT_SLICE_PARAMS };
}

export function ModelImportModal({ opened, onClose, onPlace, seed }: ModelImportModalProps): React.ReactElement {
    const [params, setParams] = useState<SliceParams>(loadStoredParams);
    // Placement-shape settings (not part of slicing).
    const [scale, setScale] = useState(200);
    const [baseLayer, setBaseLayer] = useState(0);
    const [layerGap, setLayerGap] = useState(1);

    const [fileName, setFileName] = useState<string | null>(null);
    const [modelData, setModelData] = useState<ArrayBuffer | null>(null);
    const [result, setResult] = useState<SliceResult | null>(null);
    const [colorOverrides, setColorOverrides] = useState<Record<number, string>>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const slicerRef = useRef<ModelSlicer | null>(null);
    const runIdRef = useRef(0);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const previewRef = useRef<HTMLCanvasElement | null>(null);

    // Seed params when opened for "Re-slice…". Intentionally keyed on
    // `opened` only — seed identity changes shouldn't re-fire mid-edit.
    useEffect(() => {
        if (opened && seed?.params) {
            setParams(prev => ({ ...prev, ...seed.params }));
        }
    }, [opened]);

    // Dispose the GL backend + reset transient state when the dialog closes.
    useEffect(() => {
        if (opened) return;
        runIdRef.current++;
        slicerRef.current?.dispose();
        slicerRef.current = null;
        setModelData(null);
        setFileName(null);
        setResult(null);
        setColorOverrides({});
        setError(null);
        setBusy(false);
    }, [opened]);

    // Persist last-used params.
    useEffect(() => {
        try { localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(params)); } catch { /* quota */ }
    }, [params]);

    const acceptFile = useCallback(async (file: File) => {
        setError(null);
        if (!/\.(glb|gltf)$/i.test(file.name)) {
            setError(`"${file.name}" is not a .glb/.gltf file.`);
            return;
        }
        try {
            const data = await file.arrayBuffer();
            setFileName(file.name);
            setModelData(data);
            setColorOverrides({});
        } catch (e) {
            setError(`Could not read file: ${(e as Error).message}`);
        }
    }, []);

    // Debounced re-slice on data / slicing-param change.
    useEffect(() => {
        if (!opened || !modelData) return;
        const runId = ++runIdRef.current;
        setBusy(true);
        const timer = setTimeout(async () => {
            try {
                if (!slicerRef.current) {
                    const { createModelSlicer } = await import('../slicer/loadSlicer');
                    if (runId !== runIdRef.current) return;
                    slicerRef.current = await createModelSlicer(SLICE_RESOLUTION);
                }
                const sliced = await slicerRef.current.slice(modelData, params);
                if (runId !== runIdRef.current) return;
                setResult(sliced);
                setError(null);
            } catch (e) {
                if (runId !== runIdRef.current) return;
                setResult(null);
                setError((e as Error).message || 'Slicing failed.');
            } finally {
                if (runId === runIdRef.current) setBusy(false);
            }
        }, DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [opened, modelData, params]);

    // Slices with manual color overrides applied (preview + place).
    const effectiveResult = useMemo<SliceResult | null>(() => {
        if (!result) return null;
        return {
            ...result,
            slices: result.slices.map((s, i) => ({
                ...s,
                fillCss: colorOverrides[i] ?? s.fillCss,
            })),
        };
    }, [result, colorOverrides]);

    // Stacked preview: bottom-up, lifted per slice — same polygons and
    // colors the game's blob pipeline will draw.
    useEffect(() => {
        const canvas = previewRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#101218';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (!effectiveResult) return;
        const n = effectiveResult.slices.length;
        const fit = Math.min(canvas.width, canvas.height - n * PREVIEW_LIFT_PX) * 0.82;
        const cx = canvas.width / 2;
        const cy = (canvas.height + n * PREVIEW_LIFT_PX) / 2;
        for (let i = 0; i < n; i++) {
            const slice = effectiveResult.slices[i];
            if (slice.polygons.length === 0) continue;
            const oy = cy - i * PREVIEW_LIFT_PX;
            ctx.beginPath();
            for (const poly of slice.polygons) {
                const trace = (ring: number[][]) => {
                    ring.forEach(([x, y], j) => {
                        const px = cx + x * fit;
                        const py = oy + y * fit;
                        if (j === 0) ctx.moveTo(px, py);
                        else ctx.lineTo(px, py);
                    });
                    ctx.closePath();
                };
                trace(poly.outer);
                for (const hole of poly.holes ?? []) trace(hole);
            }
            ctx.fillStyle = slice.fillCss ?? '#808080';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'hsla(0, 0%, 0%, 0.35)';
            ctx.stroke();
        }
    }, [effectiveResult]);

    const patch = (p: Partial<SliceParams>) => setParams(prev => ({ ...prev, ...p }));

    const nonEmptySlices = effectiveResult?.slices.filter(s => s.polygons.length > 0).length ?? 0;
    const totalVertices = result?.stats.totalVertices ?? 0;

    const place = () => {
        if (!effectiveResult) return;
        const feature = buildSlicedModelFeature(effectiveResult, {
            scale,
            baseLayer,
            layerGap,
            sourceName: fileName ?? seed?.sourceName,
            importParams: { ...params },
        });
        onPlace(feature);
        onClose();
    };

    return (
        <Modal
            opened={opened}
            onClose={onClose}
            title="Import 3D model"
            size="lg"
            centered
            styles={{ body: { backgroundColor: tokens.dialogBg }, header: { backgroundColor: tokens.dialogBg } }}
        >
            <Group align="flex-start" gap="md" wrap="nowrap">
                {/* Left: file + preview */}
                <Stack gap="xs" style={{ width: 300, flexShrink: 0 }}>
                    <div
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                            e.preventDefault();
                            const f = e.dataTransfer.files?.[0];
                            if (f) void acceptFile(f);
                        }}
                        style={{
                            border: '1px dashed #4a4f5c',
                            borderRadius: 6,
                            padding: 8,
                            textAlign: 'center',
                        }}
                    >
                        <Text size="xs" c="dimmed">
                            {fileName ? fileName : 'Drop a .glb / .gltf here'}
                        </Text>
                        <Button size="xs" variant="default" mt={6} onClick={() => fileInputRef.current?.click()}>
                            {fileName ? 'Choose another file' : 'Choose file'}
                        </Button>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".glb,.gltf"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void acceptFile(f);
                                e.target.value = '';
                            }}
                        />
                    </div>
                    <div style={{ position: 'relative' }}>
                        {/* The global `canvas { position: fixed; width: 100vw;
                            height: 100vh }` rule (index.html P116, for the
                            fullscreen game canvas) applies to EVERY in-DOM
                            canvas — including this preview, which it would
                            blow up to a black full-viewport overlay. Override
                            every hijacked property inline. */}
                        <canvas
                            ref={previewRef}
                            width={300}
                            height={280}
                            style={{
                                position: 'static',
                                inset: 'auto',
                                display: 'block',
                                width: '100%',
                                height: 'auto',
                                background: '#101218',
                                borderRadius: 6,
                            }}
                        />
                        {busy && (
                            <Loader size="sm" style={{ position: 'absolute', top: 8, right: 8 }} />
                        )}
                    </div>
                    {result && (
                        <Text size="xs" c="dimmed">
                            {nonEmptySlices} slices · {result.stats.triangleCount} tris · {totalVertices} contour verts
                        </Text>
                    )}
                    {totalVertices > VERTEX_BUDGET && (
                        <Text size="xs" c="yellow.5">
                            High vertex count — lower Detail or Slices to keep render cost down.
                        </Text>
                    )}
                    {effectiveResult && (
                        <Group gap={4}>
                            {effectiveResult.slices.map((s, i) => (
                                s.polygons.length === 0 ? null : (
                                    <div key={i} style={{ width: 22 }}>
                                        <SketchColorPicker
                                            label=""
                                            value={s.fillCss ?? ''}
                                            onChange={(hex) => setColorOverrides(prev => ({ ...prev, [i]: hex }))}
                                        />
                                    </div>
                                )
                            ))}
                        </Group>
                    )}
                    {error && <Alert color="red" p="xs"><Text size="xs">{error}</Text></Alert>}
                </Stack>

                {/* Right: parameters */}
                <Stack gap={6} style={{ flexGrow: 1 }}>
                    <LabeledSlider label="Slices" value={params.sliceCount} min={2} max={24} step={1}
                        onChange={(v) => patch({ sliceCount: v })} />
                    <Group gap="xs" grow>
                        <Stack gap={2}>
                            <Text size="xs" c="dimmed">Up axis</Text>
                            <SegmentedControl
                                size="xs"
                                value={params.upAxis}
                                onChange={(v) => patch({ upAxis: v as SliceParams['upAxis'] })}
                                data={[{ label: 'Y up', value: 'y' }, { label: 'Z up (Blender)', value: 'z' }]}
                            />
                        </Stack>
                    </Group>
                    <Checkbox size="xs" label="Flip upside-down models"
                        checked={params.flipUp}
                        onChange={(e) => patch({ flipUp: e.currentTarget.checked })} />
                    <Stack gap={2}>
                        <Text size="xs" c="dimmed">Mask mode</Text>
                        <SegmentedControl
                            size="xs"
                            value={params.maskMode}
                            onChange={(v) => patch({ maskMode: v as SliceParams['maskMode'] })}
                            data={[
                                { label: 'Cross-section', value: 'crossSection' },
                                { label: 'Silhouette', value: 'silhouette' },
                            ]}
                        />
                    </Stack>
                    {params.maskMode === 'silhouette' && (
                        <Checkbox size="xs" label="Fill enclosed holes"
                            checked={params.fillHoles}
                            onChange={(e) => patch({ fillHoles: e.currentTarget.checked })} />
                    )}
                    <LabeledSlider label="Detail (lower = simpler)" value={params.detail} min={0.5} max={4} step={0.25}
                        onChange={(v) => patch({ detail: v })} format={(v) => v.toFixed(2)} />
                    <LabeledSlider label="Min speck size %" value={params.minAreaPct} min={0} max={1} step={0.05}
                        onChange={(v) => patch({ minAreaPct: v })} format={(v) => v.toFixed(2)} />
                    <Stack gap={2}>
                        <Text size="xs" c="dimmed">Slice color</Text>
                        <SegmentedControl
                            size="xs"
                            value={params.colorMode}
                            onChange={(v) => patch({ colorMode: v as SliceParams['colorMode'] })}
                            data={[{ label: 'Average', value: 'average' }, { label: 'Dominant', value: 'dominant' }]}
                        />
                    </Stack>
                    <LabeledSlider label="Saturation" value={params.satAdjust} min={0} max={2} step={0.05}
                        onChange={(v) => patch({ satAdjust: v })} format={(v) => `×${v.toFixed(2)}`} />
                    <LabeledSlider label="Lightness" value={params.lightAdjust} min={0} max={2} step={0.05}
                        onChange={(v) => patch({ lightAdjust: v })} format={(v) => `×${v.toFixed(2)}`} />
                    <Group gap="xs" grow>
                        <NumberInput size="xs" label="Footprint width" value={scale} min={20} max={5000} step={10}
                            onChange={(v) => setScale(toNum(v, scale))} />
                        <NumberInput size="xs" label="Base layer" value={baseLayer} min={-100} max={10} step={1}
                            onChange={(v) => setBaseLayer(toNum(v, baseLayer))} />
                        <NumberInput size="xs" label="Layer gap" value={layerGap} min={1} max={20} step={1}
                            onChange={(v) => setLayerGap(toNum(v, layerGap))} />
                    </Group>
                    <Group justify="flex-end" mt="xs">
                        <Button size="xs" variant="default" onClick={onClose}>Cancel</Button>
                        <Button size="xs" color="blue" disabled={!effectiveResult || nonEmptySlices === 0 || busy} onClick={place}>
                            Place on map
                        </Button>
                    </Group>
                </Stack>
            </Group>
        </Modal>
    );
}
