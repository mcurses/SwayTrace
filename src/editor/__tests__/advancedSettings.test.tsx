/**
 * E63.8 — advanced track settings sit behind one "Show advanced" switch, off
 * by default and remembered. Which control is advanced is one small list.
 */
import { describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import {
    ADVANCED_CONTROLS, CONTROL_IDS, EVERYDAY_CONTROLS, SHOW_ADVANCED_KEY,
    isAdvancedControl, isControlShown, loadShowAdvanced, saveShowAdvanced,
} from '../react/advancedSettings';
import { ActionBar } from '../react/EditorChrome';
import { TrackSettingsPanel } from '../react/TrackSettingsPanel';
import { Inspector } from '../react/Inspector';
import type { EditorUICallbacks } from '../editorChromeTypes';
import type { EditorChromeState } from '../react/EditorChromeAdapter';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);
const callbacks = new Proxy({}, { get: () => jest.fn() }) as unknown as EditorUICallbacks;
const noop = (): void => undefined;

function chromeState(showAdvanced: boolean): EditorChromeState {
    return {
        saveDirty: false, canUndo: false, canRedo: false, showAdvanced,
        track: { defaultWidth: 120, resampleN: 256, applyAutoShrink: true, trackName: 'Loop' },
        light: { angle: 135, elevation: 0.6, usingGlobal: true },
        dayCycle: { t: 0.5, auto: true },
        backgroundLayers: [],
        currentTool: 'select',
        mountainSelection: null,
        modelSelection: null,
        nodeSelection: { selectedNodeId: 'n1', nodes: [{ id: 'n1' }] },
        nodeControls: { widthEnabled: true, widthValue: 1, layerEnabled: true, layerValue: 0 },
        seamOverride: { visible: true, rampLengthFraction: 0.5, launchZVelocity: 0 },
    } as unknown as EditorChromeState;
}

class MemStorage {
    data = new Map<string, string>();
    getItem(k: string): string | null { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string): void { this.data.set(k, v); }
}

describe('which control is advanced', () => {
    it('lists the expert controls in one place', () => {
        expect([...ADVANCED_CONTROLS].sort()).toEqual([
            'autoShrink', 'backgroundLayers', 'dayCycle', 'deepBackground', 'lighting',
            'modelImport', 'rebakeLighting', 'rebuildFromCenterline', 'resampleN', 'seamValues',
        ]);
    });

    it('keeps the everyday controls out of the list', () => {
        for (const id of ['trackName', 'width', 'startLine', 'bridge', 'mountains', 'decorations'] as const) {
            expect(EVERYDAY_CONTROLS).toContain(id);
            expect(isAdvancedControl(id)).toBe(false);
        }
    });

    it('classifies every control exactly once', () => {
        expect(new Set(CONTROL_IDS).size).toBe(CONTROL_IDS.length);
        expect(CONTROL_IDS.length).toBe(ADVANCED_CONTROLS.length + EVERYDAY_CONTROLS.length);
    });

    it('shows an advanced control only when the switch is on, an everyday one always', () => {
        expect(isControlShown('resampleN', false)).toBe(false);
        expect(isControlShown('resampleN', true)).toBe(true);
        expect(isControlShown('width', false)).toBe(true);
        expect(isControlShown('width', true)).toBe(true);
    });
});

describe('the remembered choice', () => {
    it('is stored under editor.showAdvanced and is off by default', () => {
        expect(SHOW_ADVANCED_KEY).toBe('editor.showAdvanced');
        expect(loadShowAdvanced(new MemStorage())).toBe(false);
    });

    it('is remembered', () => {
        const s = new MemStorage();
        saveShowAdvanced(s, true);
        expect(s.data.get('editor.showAdvanced')).toBe('1');
        expect(loadShowAdvanced(s)).toBe(true);
        saveShowAdvanced(s, false);
        expect(loadShowAdvanced(s)).toBe(false);
    });

    it('falls back to off for unreadable values and unusable storage', () => {
        const s = new MemStorage();
        s.data.set(SHOW_ADVANCED_KEY, 'maybe');
        expect(loadShowAdvanced(s)).toBe(false);
        const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
        expect(loadShowAdvanced(broken)).toBe(false);
        expect(() => saveShowAdvanced(broken, true)).not.toThrow();
        expect(loadShowAdvanced(null)).toBe(false);
    });
});

describe('the action bar', () => {
    const bar = (on: boolean) => render(
        <ActionBar state={chromeState(on)} callbacks={callbacks} onOpenHelp={noop} onCloseHelp={noop}
            onSidebarTabChange={noop} onOpenModelImport={noop} onCloseModelImport={noop}
            onConfirmAnswer={noop} onShowAdvancedChange={noop} />,
    );

    it('has the Show advanced switch, in both states', () => {
        expect(bar(false)).toContain('Show advanced');
        expect(bar(true)).toContain('Show advanced');
    });

    it('hides Rebuild, Rebake lighting and 3D Model until advanced is on', () => {
        const off = bar(false);
        for (const t of ['Rebuild', 'Rebake lighting', '3D Model']) expect(off).not.toContain(`>${t}<`);
        const on = bar(true);
        for (const t of ['Rebuild', 'Rebake lighting', '3D Model']) expect(on).toContain(`>${t}<`);
    });

    it('keeps Exit, Test, Save, Export and Import visible', () => {
        const off = bar(false);
        for (const t of ['Exit', 'Test', 'Save', 'Export', 'Import']) expect(off).toContain(`>${t}<`);
    });
});

describe('the track settings panel', () => {
    const panel = (on: boolean) => render(<TrackSettingsPanel state={chromeState(on)} callbacks={callbacks} />);

    it('shows name and width and hides the expert settings by default', () => {
        const off = panel(false);
        expect(off).toContain('Track Name');
        expect(off).toContain('Width');
        for (const t of ['Resample N', 'Auto-Shrink', 'Deep BG', 'Lighting', 'Day cycle', 'Background layers']) {
            expect(off).not.toContain(t);
        }
    });

    it('with advanced on, everything is there', () => {
        const on = panel(true);
        for (const t of ['Track Name', 'Width', 'Resample N', 'Auto-Shrink', 'Deep BG', 'Lighting', 'Day cycle', 'Background layers']) {
            expect(on).toContain(t);
        }
    });
});

describe('the node panel', () => {
    const inspector = (on: boolean) => render(<Inspector state={chromeState(on)} callbacks={callbacks} />);
    it('hides the ramp seam values until advanced is on', () => {
        expect(inspector(false)).toContain('Node Width');
        expect(inspector(false)).not.toContain('Ramp seam');
        expect(inspector(true)).toContain('Ramp seam');
    });
});
