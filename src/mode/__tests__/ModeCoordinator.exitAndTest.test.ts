/**
 * E63.6 — Exit and Test are separate from Save. Every way out of the
 * editor (Exit button, the menu's editor toggle, keys, the agent) goes
 * through ModeCoordinator; these tests drive it with a fake editor.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ModeCoordinator, EditorHandle, ModeCoordinatorCallbacks } from '../ModeCoordinator';
import { Serializer } from '../../editor/Serializer';
import type { TrackBundle } from '../../editor/EditorState';

type Listener = () => void;

function roadBundle(id = 'custom_a'): TrackBundle {
    const b = { ...Serializer.createEmptyBundle(), id, name: 'Loop' };
    b.centerPath = [{ id: 'n1', x: 0, y: 0 }, { id: 'n2', x: 100, y: 0 }, { id: 'n3', x: 50, y: 80 }] as TrackBundle['centerPath'];
    return b;
}

class FakeEditor implements EditorHandle {
    visible = false;
    dirty = false;
    bundle: TrackBundle = roadBundle();
    saveWorks = true;
    exitPrompt = false;
    loads: string[] = [];
    drafts: TrackBundle[] = [];
    saves = 0;
    messages: string[] = [];
    show(): void { this.visible = true; }
    hide(): void { this.visible = false; }
    loadCustomOrEmpty(id: string): void { this.loads.push(id); }
    loadDraft(bundle: TrackBundle): void { this.drafts.push(bundle); this.bundle = bundle; this.dirty = true; }
    isDirty(): boolean { return this.dirty; }
    getWorkingBundle(): TrackBundle | null { return this.bundle; }
    saveCurrent(): boolean {
        this.saves++;
        if (this.saveWorks) this.dirty = false;
        return this.saveWorks;
    }
    toTestBundle() {
        return { bundle: { ...this.bundle }, scaledMapSize: { width: 6, height: 6 }, finishSpawn: null };
    }
    setExitPrompt(open: boolean): void { this.exitPrompt = open; }
    showMessage(text: string): void { this.messages.push(text); }
    offers = 0;
    draftCleared = 0;
    offerDraft(): void { this.offers++; this.calls.push('offerDraft'); }
    clearDraft(): void { this.draftCleared++; }
    calls: string[] = [];
    publishOpened = 0;
    openPublish(): void { this.publishOpened++; this.calls.push('publish'); }
}

describe('leaving the editor and test driving (E63.6)', () => {
    let editor: FakeEditor;
    let stored: Set<string>;
    let callbacks: { onTestDrive: jest.Mock; onLeaveEditor: jest.Mock; onModeChanged: jest.Mock };
    let coordinator: ModeCoordinator;
    let listeners: Map<string, Listener>;
    let session: { trackName: string };

    const isBuild = (): boolean => coordinator.getModeManager()!.isBuildMode();
    const lastLeave = () => { const c = callbacks.onLeaveEditor.mock.calls; return c[c.length - 1]?.[0]; };

    beforeEach(() => {
        editor = new FakeEditor();
        stored = new Set(['custom_a']);
        session = { trackName: 'custom_a' };
        listeners = new Map();
        callbacks = { onTestDrive: jest.fn(), onLeaveEditor: jest.fn(), onModeChanged: jest.fn() };
        coordinator = new ModeCoordinator({
            canvas: { style: {} } as unknown as HTMLCanvasElement,
            eventBus: {
                emit: jest.fn(),
                on: (name: string, fn: Listener) => { listeners.set(name, fn); return () => listeners.delete(name); },
            } as never,
            state: { getSession: () => session } as never,
            editorConfig: {} as never,
            callbacks: callbacks as unknown as ModeCoordinatorCallbacks,
            isTrackStored: (id) => stored.has(id),
            editor,
        });
        coordinator.initialize();
    });

    it('opening the editor from the menu loads the driven track from storage', () => {
        listeners.get('ui:toggleEditor')!();
        expect(isBuild()).toBe(true);
        expect(editor.visible).toBe(true);
        expect(editor.loads).toEqual(['custom_a']);
    });

    describe('Exit', () => {
        beforeEach(() => coordinator.openEditor());

        it('without unsaved changes leaves at once and drives the stored track', () => {
            coordinator.requestExit();
            expect(isBuild()).toBe(false);
            expect(editor.saves).toBe(0);
            expect(editor.exitPrompt).toBe(false);
            expect(lastLeave()).toEqual({ trackId: 'custom_a', reload: true, endTestDrive: false });
        });

        it('with unsaved changes asks and stays in the editor', () => {
            editor.dirty = true;
            coordinator.requestExit();
            expect(editor.exitPrompt).toBe(true);
            expect(isBuild()).toBe(true);
            expect(callbacks.onLeaveEditor).not.toHaveBeenCalled();
        });

        it('Save and exit writes once and drives the saved track', () => {
            editor.dirty = true;
            coordinator.requestExit();
            coordinator.exitEditor('save');
            expect(editor.saves).toBe(1);
            expect(editor.exitPrompt).toBe(false);
            expect(isBuild()).toBe(false);
            expect(lastLeave()).toEqual({ trackId: 'custom_a', reload: true, endTestDrive: false });
        });

        it('a failed save keeps the creator in the editor with the changes', () => {
            editor.dirty = true;
            editor.saveWorks = false;
            coordinator.exitEditor('save');
            expect(isBuild()).toBe(true);
            expect(editor.dirty).toBe(true);
            expect(callbacks.onLeaveEditor).not.toHaveBeenCalled();
        });

        it('Discard and exit writes nothing and drives the stored version', () => {
            editor.dirty = true;
            coordinator.exitEditor('discard');
            expect(editor.saves).toBe(0);
            expect(isBuild()).toBe(false);
            expect(lastLeave()).toEqual({ trackId: 'custom_a', reload: true, endTestDrive: false });
        });

        it('Stay closes the question and changes nothing', () => {
            editor.dirty = true;
            coordinator.requestExit();
            coordinator.exitEditor('stay');
            expect(editor.exitPrompt).toBe(false);
            expect(isBuild()).toBe(true);
            expect(editor.saves).toBe(0);
        });

        it('the menu toggle and the key path ask the same question', () => {
            editor.dirty = true;
            listeners.get('ui:toggleEditor')!();
            expect(editor.exitPrompt).toBe(true);
            expect(isBuild()).toBe(true);
            coordinator.toggle();
            expect(isBuild()).toBe(true);
        });

        it('discarding a track that was never stored goes back to the track driven before', () => {
            coordinator.exitEditor('discard');
            session.trackName = 'bounds2';
            coordinator.openEditor({ kind: 'draft', bundle: roadBundle('custom_new') });
            coordinator.exitEditor('discard');
            expect(lastLeave()).toEqual({ trackId: 'bounds2', reload: false, endTestDrive: false });
        });
    });

    it('an untouched empty draft leaves without saving or reloading anything', () => {
        session.trackName = 'bounds2';
        coordinator.openEditor();
        editor.bundle = { ...Serializer.createEmptyBundle(), id: 'custom_empty' };
        editor.dirty = true;
        coordinator.requestExit();
        expect(editor.exitPrompt).toBe(false);
        expect(editor.saves).toBe(0);
        expect(lastLeave()).toEqual({ trackId: 'bounds2', reload: false, endTestDrive: false });
    });

    it('the agent/probe path leaves through the same logic, choosing save', () => {
        coordinator.enterBuildMode();
        editor.dirty = true;
        coordinator.enterPlayMode();
        expect(editor.saves).toBe(1);
        expect(isBuild()).toBe(false);
    });

    describe('Test', () => {
        beforeEach(() => {
            session.trackName = 'bounds2';
            coordinator.openEditor({ kind: 'stored', trackId: 'custom_a' });
            editor.dirty = true;
        });

        it('drives the editor track without saving it', () => {
            listeners.get('editor:requestTest')!();
            expect(editor.saves).toBe(0);
            expect(isBuild()).toBe(false);
            expect(callbacks.onTestDrive).toHaveBeenCalledTimes(1);
            const payload = callbacks.onTestDrive.mock.calls[0][0] as { bundle: TrackBundle };
            expect(payload.bundle.id).toBe('custom_a');
            expect(coordinator.isTestDriving()).toBe(true);
        });

        it('coming back shows the unsaved state as it was: no reload, still dirty', () => {
            coordinator.testDrive();
            listeners.get('ui:toggleEditor')!();
            expect(isBuild()).toBe(true);
            expect(editor.loads).toEqual(['custom_a']);
            expect(editor.dirty).toBe(true);
            expect(coordinator.isTestDriving()).toBe(false);
        });

        it('opening another track while a test drive holds unsaved work returns to that work', () => {
            coordinator.testDrive();
            coordinator.openEditor({ kind: 'stored', trackId: 'custom_b' });
            expect(isBuild()).toBe(true);
            expect(editor.loads).toEqual(['custom_a']);
            expect(editor.messages.join(' ')).toMatch(/Exit/);
        });

        it('discarding after a test reloads the track driven before and ends the test drive', () => {
            stored.delete('custom_a');
            coordinator.testDrive();
            coordinator.toggle();
            coordinator.exitEditor('discard');
            expect(lastLeave()).toEqual({ trackId: 'bounds2', reload: true, endTestDrive: true });
        });

        it('saving after a test drives the saved track and ends the test drive', () => {
            coordinator.testDrive();
            coordinator.toggle();
            coordinator.exitEditor('save');
            expect(editor.saves).toBe(1);
            expect(lastLeave()).toEqual({ trackId: 'custom_a', reload: true, endTestDrive: true });
        });
    });

    it('a draft (template, copy) opens without reading storage and counts as unsaved', () => {
        const draft = roadBundle('custom_draft');
        coordinator.openEditor({ kind: 'draft', bundle: draft });
        expect(editor.drafts).toEqual([draft]);
        expect(editor.loads).toEqual([]);
        coordinator.requestExit();
        expect(editor.exitPrompt).toBe(true);
    });

    describe('Test refuses a track with nothing to drive on (E63.3)', () => {
        it('stays in the editor and says why', () => {
            coordinator.openEditor();
            editor.bundle = { ...Serializer.createEmptyBundle(), id: 'custom_e', name: 'E' };
            coordinator.testDrive();
            expect(callbacks.onTestDrive).not.toHaveBeenCalled();
            expect(isBuild()).toBe(true);
            expect(coordinator.isTestDriving()).toBe(false);
            expect(editor.messages.join(' ')).toMatch(/no road/i);
        });
    });

    describe('opening a new track while editing (E63.2)', () => {
        it('keeps the open work and says to exit first', () => {
            coordinator.openEditor();
            const draft = { ...Serializer.createEmptyBundle(), id: 'custom_new', name: 'New' };
            coordinator.openEditor({ kind: 'draft', bundle: draft });
            expect(editor.drafts).toHaveLength(0);
            expect(isBuild()).toBe(true);
            expect(editor.messages.join(' ')).toMatch(/Exit it first/);
        });
    });
    describe('draft handling (E63.5)', () => {
        it('offers a waiting draft once, when the editor opens', () => {
            coordinator.openEditor();
            expect(editor.offers).toBe(1);
            coordinator.testDrive();
            coordinator.openEditor(); // back from a test drive: not a new opening
            expect(editor.offers).toBe(1);
        });

        it('clears the draft on every way out, and keeps it through a test drive', () => {
            coordinator.openEditor();
            editor.dirty = true;
            coordinator.testDrive();
            expect(editor.draftCleared).toBe(0);
            coordinator.openEditor();
            coordinator.exitEditor('discard');
            expect(editor.draftCleared).toBe(1);

            coordinator.openEditor();
            editor.dirty = true;
            coordinator.exitEditor('save');
            expect(editor.draftCleared).toBe(2);
        });

        it('does not clear it when a save failed and the editor stays open', () => {
            coordinator.openEditor();
            editor.dirty = true;
            editor.saveWorks = false;
            coordinator.exitEditor('save');
            expect(editor.draftCleared).toBe(0);
        });

        it('does not clear it when the creator stays', () => {
            coordinator.openEditor();
            editor.dirty = true;
            coordinator.exitEditor('stay');
            expect(editor.draftCleared).toBe(0);
        });
    });

    describe('open on a track to publish it (S63.9)', () => {
        it('loads the stored track and opens the publish dialog after the draft offer', () => {
            coordinator.openEditor({ kind: 'stored', trackId: 'custom_a', publish: true });
            expect(isBuild()).toBe(true);
            expect(editor.loads).toEqual(['custom_a']);
            expect(editor.calls).toEqual(['offerDraft', 'publish']);
        });

        it('a plain open does not open the publish dialog', () => {
            coordinator.openEditor({ kind: 'stored', trackId: 'custom_a' });
            expect(editor.publishOpened).toBe(0);
        });

        it('while already editing, the open work stays and nothing is published', () => {
            coordinator.openEditor();
            coordinator.openEditor({ kind: 'stored', trackId: 'custom_b', publish: true });
            expect(editor.publishOpened).toBe(0);
        });
    });
});
