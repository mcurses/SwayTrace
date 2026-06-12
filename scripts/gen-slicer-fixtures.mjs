#!/usr/bin/env node
/**
 * E45.5 — generates the model-slicer test fixtures as self-contained
 * .gltf files (embedded base64 buffers, vertex colors, no textures):
 *
 *   cone.gltf  — watertight cone, green base → white tip (color ramp)
 *   torus.gltf — flat torus (hole must survive cross-section slicing)
 *   tree.gltf  — thin brown trunk + wide green canopy (undercut case)
 *
 * Output: scripts/probes/fixtures/models/*.gltf
 * Deterministic — safe to re-run; commit the outputs.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'probes/fixtures/models');

/** Mesh accumulator: positions, colors (per vertex), indices. */
function meshBuilder() {
    const positions = [];
    const colors = [];
    const indices = [];
    return {
        addVertex(x, y, z, r, g, b) {
            positions.push(x, y, z);
            colors.push(r, g, b);
            return positions.length / 3 - 1;
        },
        addTri(a, b, c) { indices.push(a, b, c); },
        build() { return { positions, colors, indices }; },
    };
}

/** Closed cone: base disk at y=0 (radius r), apex at y=h. */
function addCone(m, { r, h, segments = 32, colorAt }) {
    const ring = [];
    for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        const [cr, cg, cb] = colorAt(0);
        ring.push(m.addVertex(Math.cos(a) * r, 0, Math.sin(a) * r, cr, cg, cb));
    }
    const [br, bg, bb] = colorAt(0);
    const baseCenter = m.addVertex(0, 0, 0, br, bg, bb);
    const [ar, ag, ab] = colorAt(1);
    const apex = m.addVertex(0, h, 0, ar, ag, ab);
    for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments;
        // Base disk faces DOWN (-y): wind so the outward normal points down.
        m.addTri(baseCenter, ring[i], ring[j]);
        // Side faces point outward.
        m.addTri(ring[j], ring[i], apex);
    }
}

/** Torus lying flat: tube circle of radius `tube` swept at radius R in XZ. */
function addTorus(m, { R, tube, radial = 32, tubular = 16, color }) {
    const grid = [];
    for (let i = 0; i < radial; i++) {
        const u = (i / radial) * Math.PI * 2;
        const row = [];
        for (let j = 0; j < tubular; j++) {
            const v = (j / tubular) * Math.PI * 2;
            const cx = (R + tube * Math.cos(v)) * Math.cos(u);
            const cz = (R + tube * Math.cos(v)) * Math.sin(u);
            const cy = tube * Math.sin(v) + tube; // rest on y=0
            row.push(m.addVertex(cx, cy, cz, ...color));
        }
        grid.push(row);
    }
    for (let i = 0; i < radial; i++) {
        for (let j = 0; j < tubular; j++) {
            const a = grid[i][j];
            const b = grid[(i + 1) % radial][j];
            const c = grid[(i + 1) % radial][(j + 1) % tubular];
            const d = grid[i][(j + 1) % tubular];
            m.addTri(a, b, c);
            m.addTri(a, c, d);
        }
    }
}

/** Closed cylinder from y0 to y1. */
function addCylinder(m, { r, y0, y1, segments = 24, color }) {
    const lower = [];
    const upper = [];
    for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        lower.push(m.addVertex(Math.cos(a) * r, y0, Math.sin(a) * r, ...color));
        upper.push(m.addVertex(Math.cos(a) * r, y1, Math.sin(a) * r, ...color));
    }
    const cLo = m.addVertex(0, y0, 0, ...color);
    const cHi = m.addVertex(0, y1, 0, ...color);
    for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments;
        m.addTri(cLo, lower[i], lower[j]);            // bottom cap (down)
        m.addTri(cHi, upper[j], upper[i]);            // top cap (up)
        m.addTri(lower[j], lower[i], upper[i]);       // side
        m.addTri(lower[j], upper[i], upper[j]);
    }
}

/** UV sphere centered at (0, cy, 0). */
function addSphere(m, { r, cy, rings = 16, segments = 24, color }) {
    const rows = [];
    for (let i = 0; i <= rings; i++) {
        const phi = (i / rings) * Math.PI; // 0 = top pole
        const row = [];
        for (let j = 0; j < segments; j++) {
            const theta = (j / segments) * Math.PI * 2;
            row.push(m.addVertex(
                r * Math.sin(phi) * Math.cos(theta),
                cy + r * Math.cos(phi),
                r * Math.sin(phi) * Math.sin(theta),
                ...color,
            ));
        }
        rows.push(row);
    }
    for (let i = 0; i < rings; i++) {
        for (let j = 0; j < segments; j++) {
            const k = (j + 1) % segments;
            m.addTri(rows[i][j], rows[i][k], rows[i + 1][k]);
            m.addTri(rows[i][j], rows[i + 1][k], rows[i + 1][j]);
        }
    }
}

function toGltf({ positions, colors, indices }) {
    const pos = new Float32Array(positions);
    const col = new Float32Array(colors);
    const idx = new Uint32Array(indices);

    const posBytes = Buffer.from(pos.buffer);
    const colBytes = Buffer.from(col.buffer);
    const idxBytes = Buffer.from(idx.buffer);
    const buffer = Buffer.concat([posBytes, colBytes, idxBytes]);

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            if (pos[i + k] < min[k]) min[k] = pos[i + k];
            if (pos[i + k] > max[k]) max[k] = pos[i + k];
        }
    }

    return {
        asset: { version: '2.0', generator: 'swaytrace-e45-fixture-gen' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{
            primitives: [{
                attributes: { POSITION: 0, COLOR_0: 1 },
                indices: 2,
                material: 0,
            }],
        }],
        materials: [{
            pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 },
        }],
        buffers: [{
            uri: `data:application/octet-stream;base64,${buffer.toString('base64')}`,
            byteLength: buffer.length,
        }],
        bufferViews: [
            { buffer: 0, byteOffset: 0, byteLength: posBytes.length },
            { buffer: 0, byteOffset: posBytes.length, byteLength: colBytes.length },
            { buffer: 0, byteOffset: posBytes.length + colBytes.length, byteLength: idxBytes.length },
        ],
        accessors: [
            { bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max },
            { bufferView: 1, componentType: 5126, count: col.length / 3, type: 'VEC3' },
            { bufferView: 2, componentType: 5125, count: idx.length, type: 'SCALAR' },
        ],
    };
}

await mkdir(OUT_DIR, { recursive: true });

{
    const m = meshBuilder();
    addCone(m, {
        r: 0.5, h: 1,
        colorAt: (t) => [0.15 + 0.75 * t, 0.45 + 0.5 * t, 0.15 + 0.75 * t], // green → near-white
    });
    await writeFile(path.join(OUT_DIR, 'cone.gltf'), JSON.stringify(toGltf(m.build())));
}
{
    const m = meshBuilder();
    addTorus(m, { R: 0.35, tube: 0.12, color: [0.7, 0.25, 0.2] });
    await writeFile(path.join(OUT_DIR, 'torus.gltf'), JSON.stringify(toGltf(m.build())));
}
{
    const m = meshBuilder();
    addCylinder(m, { r: 0.08, y0: 0, y1: 0.55, color: [0.45, 0.3, 0.15] }); // trunk
    addSphere(m, { r: 0.42, cy: 0.78, color: [0.18, 0.5, 0.2] });           // canopy
    await writeFile(path.join(OUT_DIR, 'tree.gltf'), JSON.stringify(toGltf(m.build())));
}

console.log(`fixtures written to ${OUT_DIR}`);
