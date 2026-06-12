/**
 * E45.2 — three.js render backend for the model slicer.
 *
 * THE ONLY MODULE THAT IMPORTS three.js. It is reached exclusively via
 * `await import('./threeBackend')` from the editor import dialog, so
 * webpack splits it (plus three) into a lazy chunk and the game bundle
 * never pays for it. Never import this from code that jest loads —
 * three ships ESM that Jest's CJS runtime can't parse.
 *
 * Render strategy per slice (see STORIES.md for the reasoning):
 * - mask `crossSection`: clip everything above the cut height, render
 *   BACK faces only in flat white — backface-visible pixels mark solid
 *   interior (GPU capping trick). Exact for closed meshes; holes and
 *   undercuts survive.
 * - mask `silhouette`: clip to the slab band, render both faces flat
 *   white — covered pixels are the slab's top-down silhouette.
 * - color: clip to the slab band, render both faces with unlit
 *   materials (original maps / vertex colors / base color).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SliceSlab } from './slicePlan';
import {
    LoadedModelInfo,
    MaskMode,
    SliceImage,
    SliceRenderBackend,
    UpAxis,
} from './sliceTypes';

/** Frustum half-extent in normalized units (footprint 1.0 + margin). */
const FRUSTUM_HALF = 0.55;
const RESOLUTION = 512;

export function createThreeBackend(resolution = RESOLUTION): SliceRenderBackend {
    return new ThreeSliceBackend(resolution);
}

class ThreeSliceBackend implements SliceRenderBackend {
    private renderer: THREE.WebGLRenderer | null = null;
    private target: THREE.WebGLRenderTarget | null = null;
    private scene: THREE.Scene | null = null;
    private camera: THREE.OrthographicCamera | null = null;
    /** Mesh list with original (unlit-converted) + white mask materials. */
    private meshes: { mesh: THREE.Mesh; colorMat: THREE.Material; maskMat: THREE.MeshBasicMaterial }[] = [];
    private readback: Uint8Array;

    constructor(private resolution: number) {
        this.readback = new Uint8Array(resolution * resolution * 4);
    }

    async load(data: ArrayBuffer, opts: { upAxis: UpAxis; flipUp: boolean }): Promise<LoadedModelInfo> {
        this.disposeModel();
        this.ensureRenderer();

        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
            new GLTFLoader().parse(
                data,
                '',
                (g) => resolve(g as unknown as { scene: THREE.Group }),
                (err) => reject(new Error(`Could not parse model: ${(err as ErrorEvent)?.message ?? err}`)),
            );
        });

        // Re-orient so the chosen up axis becomes +Y, then recenter at
        // the origin and scale the footprint's larger dimension to 1.
        const root = new THREE.Group();
        const inner = new THREE.Group();
        inner.add(gltf.scene);
        if (opts.upAxis === 'z') inner.rotation.x = -Math.PI / 2;
        if (opts.flipUp) inner.rotation.z += Math.PI;
        root.add(inner);
        root.updateMatrixWorld(true);

        const bbox = new THREE.Box3().setFromObject(root);
        if (bbox.isEmpty()) throw new Error('Model has no visible geometry.');
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        bbox.getSize(size);
        bbox.getCenter(center);
        const footprint = Math.max(size.x, size.z);
        if (footprint <= 0) throw new Error('Model footprint is degenerate.');
        const s = 1 / footprint;

        const normalized = new THREE.Group();
        normalized.add(root);
        root.position.set(-center.x, -center.y, -center.z);
        normalized.scale.setScalar(s);
        normalized.updateMatrixWorld(true);

        this.scene = new THREE.Scene();
        this.scene.add(normalized);

        // Convert every mesh material to an unlit equivalent (color
        // pass) and prepare a flat-white clone (mask pass). Triangle
        // count gathered in the same walk.
        let triangles = 0;
        this.meshes = [];
        normalized.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh || !mesh.geometry) return;
            const geom = mesh.geometry as THREE.BufferGeometry;
            const pos = geom.getAttribute('position');
            if (pos) triangles += (geom.index ? geom.index.count : pos.count) / 3;

            const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material & {
                map?: THREE.Texture | null;
                color?: THREE.Color;
                vertexColors?: boolean;
            };
            const colorMat = new THREE.MeshBasicMaterial({
                map: src?.map ?? null,
                color: src?.color ? src.color.clone() : new THREE.Color(0xffffff),
                vertexColors: !!src?.vertexColors,
                side: THREE.DoubleSide,
            });
            const maskMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
            this.meshes.push({ mesh, colorMat, maskMat });
            mesh.material = colorMat;
        });
        if (this.meshes.length === 0) throw new Error('Model contains no meshes.');

        const nb = new THREE.Box3().setFromObject(normalized);
        this.camera = new THREE.OrthographicCamera(
            -FRUSTUM_HALF, FRUSTUM_HALF, FRUSTUM_HALF, -FRUSTUM_HALF,
            0.01, 10 + (nb.max.y - nb.min.y),
        );
        // Top-down: camera above looking along -Y; model +Z maps to
        // image-up via the up vector. ModelSlicer flips rows on read,
        // so local +y in slice space = model -Z (screen-down in the
        // editor's y-down world). Net orientation is pinned by probe 25.
        this.camera.position.set(0, nb.max.y + 1, 0);
        this.camera.up.set(0, 0, -1);
        this.camera.lookAt(0, 0, 0);

        return {
            triangleCount: Math.round(triangles),
            heightExtent: { min: nb.min.y, max: nb.max.y },
            pxPerUnit: this.resolution / (FRUSTUM_HALF * 2),
        };
    }

    renderMask(slab: SliceSlab, mode: MaskMode): SliceImage {
        const planes = mode === 'crossSection'
            ? [new THREE.Plane(new THREE.Vector3(0, -1, 0), slab.cut)]
            : [
                new THREE.Plane(new THREE.Vector3(0, 1, 0), -slab.band[0]),
                new THREE.Plane(new THREE.Vector3(0, -1, 0), slab.band[1]),
            ];
        for (const { mesh, maskMat } of this.meshes) {
            maskMat.clippingPlanes = planes;
            maskMat.side = mode === 'crossSection' ? THREE.BackSide : THREE.DoubleSide;
            mesh.material = maskMat;
        }
        return this.renderPass();
    }

    renderColor(slab: SliceSlab): SliceImage {
        const planes = [
            new THREE.Plane(new THREE.Vector3(0, 1, 0), -slab.band[0]),
            new THREE.Plane(new THREE.Vector3(0, -1, 0), slab.band[1]),
        ];
        for (const { mesh, colorMat } of this.meshes) {
            (colorMat as THREE.MeshBasicMaterial).clippingPlanes = planes;
            mesh.material = colorMat;
        }
        return this.renderPass();
    }

    private renderPass(): SliceImage {
        if (!this.renderer || !this.scene || !this.camera || !this.target) {
            throw new Error('Backend not loaded.');
        }
        this.renderer.setRenderTarget(this.target);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear();
        this.renderer.render(this.scene, this.camera);
        this.renderer.readRenderTargetPixels(this.target, 0, 0, this.resolution, this.resolution, this.readback);
        this.renderer.setRenderTarget(null);
        return {
            data: new Uint8ClampedArray(this.readback),
            width: this.resolution,
            height: this.resolution,
        };
    }

    private ensureRenderer(): void {
        if (this.renderer) return;
        const canvas = document.createElement('canvas');
        canvas.width = this.resolution;
        canvas.height = this.resolution;
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false });
        this.renderer.setSize(this.resolution, this.resolution, false);
        this.renderer.localClippingEnabled = true;
        this.target = new THREE.WebGLRenderTarget(this.resolution, this.resolution, {
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
        });
    }

    private disposeModel(): void {
        for (const { colorMat, maskMat } of this.meshes) {
            colorMat.dispose();
            maskMat.dispose();
        }
        this.meshes = [];
        this.scene = null;
        this.camera = null;
    }

    dispose(): void {
        this.disposeModel();
        this.target?.dispose();
        this.target = null;
        this.renderer?.dispose();
        this.renderer = null;
    }
}
