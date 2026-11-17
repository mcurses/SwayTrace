import React, { useEffect, useState } from 'react';
import { Button, Modal, Tabs } from '@mantine/core';
import { MountDeps } from './mount';
import SessionPanel from './components/SessionPanel';
import LeaderboardPanel from './components/LeaderboardPanel';
import GarageSection from './components/GarageSection';
import { TrackManagerContent } from './TrackManagerOverlay';
import { GameEventBus } from '../runtime/events/GameEvents';
import { isTouchDevice } from '../runtime/MobileEnv';
import { uiModeOf, UiMode } from './uiMode';
import { fetchProvidersResult, getAuthToken } from '../net/AuthClient';
import { signInProviders } from '../net/signInProviders';
import { tokens } from './theme';

/**
 * E57.1 — THE menu. One overlay with Play / Tracks / Garage sections
 * and a first-class Editor action, replacing the scattered set (gear
 * popover, standalone session popover, separate track-manager modal,
 * bespoke mobile drawer). Never auto-opens: instant drive stays the
 * landing experience; Esc (outside the editor) or the corner buttons
 * summon it.
 */

export type MenuTab = 'play' | 'tracks' | 'garage';

export default function MainMenu(props: MountDeps & { lockedCar: string | null }) {
    const [opened, setOpened] = useState(false);
    const [tab, setTab] = useState<MenuTab>('play');
    const [mode, setMode] = useState<UiMode>('play'); // mirrors mode:changed

    const events = props.events as GameEventBus;
    const mobile = isTouchDevice();
    // E65.7 — whether this server offers any sign-in, asked once the menu
    // first opens. Unknown (not asked yet, or unreachable) counts as offered,
    // so the old wording stays unless the server said it has none.
    const [signInOffered, setSignInOffered] = useState(true);
    const [providersAsked, setProvidersAsked] = useState(false);
    useEffect(() => {
        if (!opened || providersAsked) return;
        setProvidersAsked(true);
        let cancelled = false;
        void fetchProvidersResult().then((list) => {
            if (!cancelled && list !== null) setSignInOffered(signInProviders(list).length > 0);
        });
        return () => { cancelled = true; };
    }, [opened, providersAsked]);

    useEffect(() => {
        const offs = [
            events.on('ui:openMenu' as any, (ev: any) => {
                setTab((ev?.tab as MenuTab) ?? 'play');
                setOpened(true);
            }),
            // Legacy deep links (editor export, T hotkey) land on Tracks.
            events.on('ui:openTrackManager', () => {
                setTab('tracks');
                setOpened(true);
            }),
            events.on('ui:closeTrackManager', () => setOpened(false)),
            events.on('mode:changed', (ev) => setMode(uiModeOf(ev.mode))),
        ];
        return () => { offs.forEach((off) => off()); };
    }, [events]);

    // Esc toggles the menu in play mode only (the editor owns its keys;
    // typing in inputs is unaffected because Esc doesn't edit text).
    useEffect(() => {
        function onKey(e: KeyboardEvent) {
            if (e.key !== 'Escape') return;
            if (mode !== 'play') return;
            setOpened((o) => !o);
        }
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [mode]);

    // E64.4 — tell the floating cards (the controls card) to step aside.
    useEffect(() => {
        events.emit('ui:menuOpenChanged', { open: opened });
    }, [events, opened]);

    const close = () => setOpened(false);

    return (
        <Modal
            opened={opened}
            onClose={close}
            title="SwayTrace"
            size="xl"
            fullScreen={mobile}
            withCloseButton
            closeOnEscape={false} // the window listener below owns Esc (both directions)
            styles={{
                content: mobile
                    ? { maxWidth: '100vw', maxHeight: '100vh', height: '100vh', background: tokens.dialogBg }
                    : { maxWidth: '90vw', maxHeight: '85vh', background: tokens.dialogBg },
                body: { padding: 0, overflowY: 'auto', background: tokens.dialogBg, color: tokens.text },
                header: { background: tokens.dialogBg, color: tokens.text },
                title: { fontWeight: 700 },
            }}
        >
            <div data-testid="main-menu">
                <Tabs value={tab} onChange={(v) => { if (v) setTab(v as MenuTab); }} keepMounted={false}>
                    <Tabs.List style={{ padding: '0 1rem' }}>
                        <Tabs.Tab value="play" data-testid="menu-tab-play">Play</Tabs.Tab>
                        <Tabs.Tab value="tracks" data-testid="menu-tab-tracks">Tracks</Tabs.Tab>
                        <Tabs.Tab value="garage" data-testid="menu-tab-garage">Garage</Tabs.Tab>
                        <Button
                            size="xs"
                            variant="default"
                            ml="auto"
                            my={6}
                            mr={mobile ? '1rem' : 8}
                            data-testid="menu-show-controls"
                            onClick={() => { close(); events.emit('ui:showControls'); }}
                        >
                            Controls
                        </Button>
                        {!mobile && (
                            <Button
                                size="xs"
                                color="blue"
                                my={6}
                                mr="1rem"
                                data-testid="menu-open-editor"
                                onClick={() => { close(); props.actions.toggleEditor(); }}
                            >
                                Open editor
                            </Button>
                        )}
                    </Tabs.List>

                    <Tabs.Panel value="play" style={{ padding: '1rem' }}>
                        <SessionPanel
                            controller={props.roomController ?? null}
                            client={props.sessionClient ?? null}
                            visible
                            inline
                            currentTrackName={props.session?.trackName}
                            publishCurrentTrackIfLocal={props.publishCurrentTrackIfLocal}
                            localTrackToPublish={props.localTrackToPublish}
                            isSignedIn={() => getAuthToken() !== null}
                            signInOffered={signInOffered}
                            events={events}
                            carTypes={props.carTypes}
                        />
                        {mobile && (
                            <div style={{ marginTop: 12 }}>
                                <LeaderboardPanel trackName={props.session.trackName} visible />
                            </div>
                        )}
                    </Tabs.Panel>

                    <Tabs.Panel value="tracks">
                        <TrackManagerContent
                            currentTrack={props.session.trackName}
                            actions={{
                                loadTrack: props.actions.loadTrack,
                                openEditor: (target) => {
                                    close();
                                    props.actions.openEditor(target);
                                },
                            }}
                            onClose={close}
                        />
                    </Tabs.Panel>

                    <Tabs.Panel value="garage" style={{ padding: '1rem' }}>
                        <GarageSection
                            session={props.session}
                            carTypes={props.carTypes}
                            actions={props.actions}
                            lockedCar={props.lockedCar}
                        />
                    </Tabs.Panel>
                </Tabs>
            </div>
        </Modal>
    );
}
