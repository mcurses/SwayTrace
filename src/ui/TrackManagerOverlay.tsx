import React, {useState, useEffect, useMemo} from 'react';
import {
    TextInput,
    Select,
    Button,
    Group,
    Stack,
    SimpleGrid,
    Card,
    Text,
    Badge,
    Notification,
    Tabs,
} from '@mantine/core';
import {IconSearch, IconDownload} from '@tabler/icons-react';
import TrackData from '../components/Playfield/TrackData';
import {Integrations} from '../editor/Integrations';
import {Serializer} from '../editor/Serializer';
import {publishSharedTrack, listSharedTracksResult, fetchSharedTrack, localIdForShared, SharedTrackListItem} from '../net/TrackSharingClient';
import {getTrackThumb, clearThumbnailCache} from './trackThumbnails';
import {EDITOR_TO_WORLD_SCALE} from '../config/Scale';
import {ToolbarActionId, TrackActionId} from './trackManagerActions';
import TrackManagerToolbar from './components/TrackManagerToolbar';
import TrackCard from './components/TrackCard';
import {TrackDialogs, TrackDialogState} from './components/TrackDialogs';

// E57.2 — the Modal shell is gone: MainMenu hosts this content in its
// Tracks tab (mounted only while visible, so no isOpen gating).
interface TrackManagerProps {
    onClose: () => void;
    currentTrack: string;
    actions: {
        loadTrack: (name: string) => void;
        openEditor: (trackId?: string) => void;
    };
}

interface TrackRow extends Record<string, unknown> {
    id: string;
    name: string;
    displayName: string;
    type: 'builtin' | 'custom' | 'community';
    background: string;
    updatedAt?: number;
    bounds: number[][][];
    mapSize?: { width: number; height: number };
    sharedId?: string;
}

/** Save a bundle; a failed save (storage full or unreadable) becomes an error the caller's catch reports. */
function saveOrThrow(bundle: Parameters<typeof Serializer.saveToLocalStorage>[0]): void {
    if (!Serializer.saveToLocalStorage(bundle)) {
        throw new Error('Track could not be saved: browser storage is full or unreadable');
    }
}


export function TrackManagerContent({onClose, currentTrack, actions}: TrackManagerProps) {
    const [tracks, setTracks] = useState<TrackRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [sortStatus, setSortStatus] = useState<{ columnAccessor: string; direction: 'asc' | 'desc' }>({
        columnAccessor: 'displayName',
        direction: 'asc'
    });
    // E63.1 — rename and delete ask in a dialog of the app.
    const [dialog, setDialog] = useState<TrackDialogState>(null);
    const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
    const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [community, setCommunity] = useState<SharedTrackListItem[]>([]);
    const [communityLoading, setCommunityLoading] = useState(false);
    const [communityError, setCommunityError] = useState<string | null>(null);
    // E30.3 — current tab. 'local' shows the existing local + builtin
    // tracks; 'server' shows the Browse-server panel which auto-fetches
    // on first visit and exposes a Refresh button.
    const [activeTab, setActiveTab] = useState<string>('local');


    // Load tracks data on mount (the menu mounts this tab lazily).
    useEffect(() => {
        loadTracks();
    }, []);

    // Generate thumbnails
    useEffect(() => {
        tracks.forEach(track => {
            if (!thumbnails[track.id]) {
                const cacheKey = track.updatedAt ? track.updatedAt.toString() : 'default';
                getTrackThumb(track.id, track, cacheKey).then(dataURL => {
                    setThumbnails(prev => ({...prev, [track.id]: dataURL}));
                });
            }
        });
    }, [tracks]);

    async function loadTracks() {
        setLoading(true);
        try {
            if (!TrackData.loaded) {
                await TrackData.loadFromJSON();
            }

            const allTracks: TrackRow[] = [];

            // Add built-in tracks
            for (const track of TrackData.tracks) {
                if (!Integrations.isCustomTrack(track.name)) {
                    allTracks.push({
                        id: track.name,
                        name: track.name,
                        displayName: TrackData.getDisplayName(track.name),
                        type: 'builtin',
                        background: track.background,
                        bounds: track.bounds,
                        mapSize: {width: track.mapSize?.width || 5000, height: track.mapSize?.height || 4000},
                    });
                }
            }

            // Add custom tracks in order
            const customTracks: TrackRow[] = [];
            for (const track of TrackData.tracks) {
                if (Integrations.isCustomTrack(track.name)) {
                    const bundle = Integrations.getCustomTrackBundle(track.name);
                    customTracks.push({
                        id: track.name,
                        name: track.name,
                        displayName: bundle?.name || TrackData.getDisplayName(track.name),
                        type: 'custom',
                        background: track.background,
                        updatedAt: bundle?.updatedAt,
                        bounds: track.bounds,
                        mapSize: {width: track.mapSize?.width || 5000, height: track.mapSize?.height || 4000},
                    });
                }
            }


            // Community tracks that aren't already cached locally
            const communityRows: TrackRow[] = community
                .filter(item => !TrackData.tracks.some((t) => t.name === localIdForShared(item.id)))
                .map(item => ({
                    id: `community:${item.id}`,
                    name: `community:${item.id}`,
                    displayName: item.name,
                    type: 'community' as const,
                    background: 'starField',
                    updatedAt: item.createdAt,
                    bounds: [],
                    sharedId: item.id,
                }));

            setTracks([...allTracks, ...customTracks, ...communityRows]);
        } catch (error) {
            console.error('Failed to load tracks:', error);
            showNotification('error', 'Failed to load tracks');
        } finally {
            setLoading(false);
        }
    }

    function showNotification(type: 'success' | 'error', message: string) {
        setNotification({type, message});
        setTimeout(() => setNotification(null), 3000);
    }

    // Filter and sort tracks
    const filteredTracks = useMemo(() => {
        let filtered = tracks
            // E30.3 — community tracks live in the Browse-server tab
            // now; keep them out of the "My tracks" data table.
            .filter(track => track.type !== 'community')
            .filter(track => {
                const searchLower = search.toLowerCase();
                return (
                    track.displayName.toLowerCase().includes(searchLower) ||
                    track.name.toLowerCase().includes(searchLower) ||
                    track.background.toLowerCase().includes(searchLower) ||
                    track.type.toLowerCase().includes(searchLower)
                );
            });

        // Sort
        filtered.sort((a, b) => {
            const {columnAccessor, direction} = sortStatus;
            let aVal: any, bVal: any;

            switch (columnAccessor) {
                case 'displayName':
                    aVal = a.displayName;
                    bVal = b.displayName;
                    break;
                case 'updatedAt':
                    aVal = a.updatedAt || 0;
                    bVal = b.updatedAt || 0;
                    break;
                case 'type':
                    aVal = a.type;
                    bVal = b.type;
                    break;
                default:
                    return 0;
            }

            if (aVal < bVal) return direction === 'asc' ? -1 : 1;
            if (aVal > bVal) return direction === 'asc' ? 1 : -1;
            return 0;
        });

        return filtered;
    }, [tracks, search, sortStatus]);

    async function handleBrowseCommunity() {
        setCommunityLoading(true);
        try {
            // E61.5 — an unreachable server is not "nobody shared a track yet".
            const result = await listSharedTracksResult();
            if ('items' in result) {
                setCommunity(result.items);
                setCommunityError(null);
            } else {
                setCommunityError(result.message);
            }
        } finally {
            setCommunityLoading(false);
        }
    }

    // Refresh the rendered list when community data changes.
    useEffect(() => {
        if (community.length > 0) {
            loadTracks();
        }
    }, [community]);

    // Actions
    // E63.1 — every action is given the one track it acts on (its card's
    // menu). There is no selection any more, so an action cannot hit a
    // track other than the one whose menu was opened.
    async function handleLoad(track: TrackRow) {
        actions.loadTrack(track.name);
        onClose();
        showNotification('success', `Loaded track: ${track.displayName}`);
    }

    async function handleRename(id: string, newName: string) {
        setDialog(null);
        try {
            const bundle = Integrations.getCustomTrackBundle(id);
            if (!bundle) throw new Error('Track bundle not found');

            bundle.name = newName;
            bundle.updatedAt = Date.now();

            saveOrThrow(bundle);
            TrackData.refreshCustomTracks();
            clearThumbnailCache(id);

            await loadTracks();
            showNotification('success', 'Track renamed');
        } catch (error) {
            console.error('Failed to rename track:', error);
            showNotification('error', 'Failed to rename track');
        }
    }

    async function handleDelete(id: string) {
        setDialog(null);
        try {
            Serializer.deleteFromLocalStorage(id);
            clearThumbnailCache(id);
            TrackData.refreshCustomTracks();

            // If current session track was deleted, load default
            if (id === currentTrack) {
                actions.loadTrack('bounds2');
            }

            await loadTracks();
            showNotification('success', 'Track deleted');
        } catch (error) {
            console.error('Failed to delete track:', error);
            showNotification('error', 'Failed to delete track');
        }
    }

    async function handleDuplicate(track: TrackRow) {
        try {
            const bundle = Integrations.getCustomTrackBundle(track.id);
            if (!bundle) throw new Error('Track bundle not found');

            const newBundle = JSON.parse(JSON.stringify(bundle));
            newBundle.id = 'imported_' + Math.random().toString(36).substr(2, 9);
            newBundle.name = `Copy of ${bundle.name}`;
            newBundle.createdAt = Date.now();
            newBundle.updatedAt = Date.now();

            saveOrThrow(newBundle);
            TrackData.refreshCustomTracks();

            await loadTracks();
            showNotification('success', `Duplicated "${track.displayName}"`);
        } catch (error) {
            console.error('Failed to duplicate track:', error);
            showNotification('error', 'Failed to duplicate track');
        }
    }

    /** A built-in track as an editable bundle: its walls become hand-drawn bounds. */
    function bundleFromBuiltin(track: TrackRow, name: string) {
        const bundle = Serializer.createEmptyBundle();
        bundle.name = name;
        bundle.background = track.background;
        bundle.mapSize = track.mapSize || {width: 5000, height: 4000};
        bundle.manualBounds = track.bounds.map(ring =>
            ring.map(point => [point[0] / EDITOR_TO_WORLD_SCALE, point[1] / EDITOR_TO_WORLD_SCALE])
        );
        return bundle;
    }

    async function handleExport(track: TrackRow) {
        try {
            const bundle = track.type === 'custom'
                ? Integrations.getCustomTrackBundle(track.id)
                : bundleFromBuiltin(track, track.displayName);
            if (!bundle) throw new Error('Track bundle not found');
            Serializer.exportToFile(bundle);
            showNotification('success', `Exported "${track.displayName}"`);
        } catch (error) {
            console.error('Failed to export track:', error);
            showNotification('error', 'Failed to export track');
        }
    }

    async function handleImport() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.multiple = true;

        input.onchange = async (e) => {
            const files = (e.target as HTMLInputElement).files;
            if (!files) return;

            try {
                for (const file of Array.from(files)) {
                    const bundle = await Serializer.importFromFile(file);
                    saveOrThrow(bundle);
                }
                TrackData.refreshCustomTracks();

                await loadTracks();
                showNotification('success', `Imported ${files.length} track(s)`);
            } catch (error) {
                console.error('Failed to import tracks:', error);
                showNotification('error', 'Failed to import tracks');
            }
        };

        input.click();
    }

    async function handleOpenInEditor(track: TrackRow) {
        if (track.type === 'custom') {
            actions.openEditor(track.id);
            onClose();
            return;
        }
        // A built-in track is never changed: editing it makes a copy.
        try {
            const bundle = bundleFromBuiltin(track, `${track.displayName} (Custom)`);
            saveOrThrow(bundle);
            TrackData.refreshCustomTracks();

            actions.openEditor(bundle.id);
            onClose();

            showNotification('success', 'Made a copy and opened it in the editor');
        } catch (error) {
            console.error('Failed to convert track:', error);
            showNotification('error', 'Failed to copy the track');
        }
    }

    async function handleShare(target: TrackRow) {
        if (target.type !== 'custom') return;

        try {
            const bundle = Integrations.getCustomTrackBundle(target.id);
            if (!bundle) throw new Error('Track bundle not found');

            const result = await publishSharedTrack(bundle);
            if (!result) {
                showNotification('error', 'Failed to publish — is the server running?');
                return;
            }
            // E30.4 — server returns {id: '', url: '', reason} on a P090
            // validation failure. Surface the reason verbatim so the
            // user sees "centerPath length > 2000" etc.
            if (result.id === '' && result.reason) {
                showNotification('error', `Publish rejected: ${result.reason}`);
                return;
            }

            const shareUrl = `${location.origin}/?track=${result.id}`;
            try {
                await navigator.clipboard.writeText(shareUrl);
                showNotification('success', `Published! URL copied: ${shareUrl}`);
            } catch {
                // Clipboard can fail on insecure origins; still show the URL.
                showNotification('success', `Published at ${shareUrl}`);
            }
            // E30.4 — refresh the Browse-server cache so the newly
            // published track shows up next time the tab is opened.
            setCommunity([]);
        } catch (error) {
            console.error('Failed to share track:', error);
            showNotification('error', 'Failed to share track');
        }
    }

    async function handleCreateNew() {
        try {
            const bundle = Serializer.createEmptyBundle();
            saveOrThrow(bundle);
            TrackData.refreshCustomTracks();

            actions.openEditor(bundle.id);
            onClose();

            showNotification('success', 'Created new track');
        } catch (error) {
            console.error('Failed to create new track:', error);
            showNotification('error', 'Failed to create new track');
        }
    }

    function openServerTab() {
        setActiveTab('server');
        if (community.length === 0 && !communityLoading) {
            void handleBrowseCommunity();
        }
    }

    function handleToolbar(id: ToolbarActionId) {
        if (id === 'new') void handleCreateNew();
        else if (id === 'import') void handleImport();
        else openServerTab();
    }

    function handleTrackAction(track: TrackRow, action: TrackActionId) {
        switch (action) {
            case 'play': void handleLoad(track); break;
            case 'edit': void handleOpenInEditor(track); break;
            case 'rename': setDialog({kind: 'rename', id: track.id, displayName: track.displayName}); break;
            case 'duplicate': void handleDuplicate(track); break;
            case 'publish': void handleShare(track); break;
            case 'export': void handleExport(track); break;
            case 'delete': setDialog({kind: 'delete', id: track.id, displayName: track.displayName}); break;
        }
    }

    return (
        <>
            <Tabs value={activeTab} onChange={(v) => {
                if (!v) return;
                setActiveTab(v);
                // E30.3 — auto-fetch when the Browse tab is opened for the
                // first time (or when the cache is empty). Otherwise the
                // user has to click Refresh to see anything.
                if (v === 'server' && community.length === 0 && !communityLoading) {
                    void handleBrowseCommunity();
                }
            }}>
                <Tabs.List style={{padding: '0 1rem'}}>
                    <Tabs.Tab value="local">My tracks</Tabs.Tab>
                    <Tabs.Tab value="server">Browse server</Tabs.Tab>
                </Tabs.List>

                <Tabs.Panel value="server" style={{padding: '1rem'}}>
                    <Stack gap="md">
                        <Group justify="space-between">
                            <Text size="sm" c="dimmed">
                                {communityLoading ? 'Fetching…' : `${community.length} shared track${community.length === 1 ? '' : 's'}`}
                            </Text>
                            <Button
                                leftSection={<IconDownload size={16}/>}
                                onClick={handleBrowseCommunity}
                                loading={communityLoading}
                                variant="default"
                            >
                                Refresh
                            </Button>
                        </Group>
                        {communityError && !communityLoading && (
                            <Text c="red" ta="center" py="xl" data-testid="community-error" role="alert">
                                {communityError}
                            </Text>
                        )}
                        {community.length === 0 && !communityLoading && !communityError && (
                            <Text c="dimmed" ta="center" py="xl" data-testid="community-empty">
                                No tracks shared yet. Be the first.
                            </Text>
                        )}
                        {community.map((item) => (
                            <Card
                                key={item.id}
                                withBorder
                                padding="sm"
                                style={{cursor: 'pointer'}}
                                onClick={async () => {
                                    try {
                                        const bundle = await fetchSharedTrack(item.id);
                                        if (!bundle) {
                                            showNotification('error', 'Failed to fetch shared track');
                                            return;
                                        }
                                        const localName = localIdForShared(item.id);
                                        const localBundle = {...bundle, id: localName, updatedAt: Date.now()};
                                        saveOrThrow(localBundle);
                                        TrackData.refreshCustomTracks();
                                        actions.loadTrack(localName);
                                        onClose();
                                        showNotification('success', `Downloaded "${item.name}"`);
                                    } catch (error) {
                                        console.error('Failed to download shared track:', error);
                                        showNotification('error', error instanceof Error ? error.message : 'Failed to download shared track');
                                    }
                                }}
                            >
                                <Group justify="space-between">
                                    <Stack gap={2}>
                                        <Text fw={500}>{item.name}</Text>
                                        <Text size="xs" c="dimmed">
                                            {item.authorName ? `by ${item.authorName} · ` : ''}
                                            {item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}
                                        </Text>
                                    </Stack>
                                    <Badge size="sm" color="grape">community</Badge>
                                </Group>
                            </Card>
                        ))}
                    </Stack>
                </Tabs.Panel>

                <Tabs.Panel value="local">

            <Stack gap="md" style={{padding: '1rem'}}>
                <Group gap="sm" justify="space-between">
                    <TrackManagerToolbar onAction={handleToolbar} browseLoading={communityLoading}/>
                    <Group gap="sm">
                        <TextInput
                            placeholder="Search tracks..."
                            aria-label="Search tracks"
                            leftSection={<IconSearch size={16}/>}
                            value={search}
                            onChange={(e) => setSearch(e.currentTarget.value)}
                        />
                        <Select
                            aria-label="Sort tracks"
                            w={130}
                            value={`${sortStatus.columnAccessor}-${sortStatus.direction}`}
                            onChange={(value) => {
                                if (value) {
                                    const [columnAccessor, direction] = value.split('-');
                                    setSortStatus({columnAccessor, direction: direction as 'asc' | 'desc'});
                                }
                            }}
                            data={[
                                {value: 'displayName-asc', label: 'Name ↑'},
                                {value: 'displayName-desc', label: 'Name ↓'},
                                {value: 'updatedAt-desc', label: 'Newest first'},
                                {value: 'type-desc', label: 'Yours first'},
                            ]}
                        />
                    </Group>
                </Group>

                {!loading && filteredTracks.length === 0 && (
                    <Text c="dimmed" ta="center" py="xl">No track matches "{search}".</Text>
                )}

                {/* E63.1 — every track is a card; what can be done to it is in its menu. */}
                <SimpleGrid cols={{base: 2, sm: 3, md: 4}} spacing="sm">
                    {filteredTracks.map(track => (
                        <TrackCard
                            key={track.id}
                            id={track.id}
                            displayName={track.displayName}
                            type={track.type}
                            isCurrent={track.name === currentTrack}
                            thumbnail={thumbnails[track.id]}
                            onAction={(action) => handleTrackAction(track, action)}
                        />
                    ))}
                </SimpleGrid>
            </Stack>
                </Tabs.Panel>
            </Tabs>

            <TrackDialogs
                state={dialog}
                onClose={() => setDialog(null)}
                onRename={(id, name) => void handleRename(id, name)}
                onDelete={(id) => void handleDelete(id)}
            />

            {/* Notifications */}
            {notification && (
                <Notification
                    color={notification.type === 'error' ? 'red' : 'green'}
                    onClose={() => setNotification(null)}
                    style={{
                        position: 'fixed',
                        top: 20,
                        right: 20,
                        zIndex: 1000,
                    }}
                >
                    {notification.message}
                </Notification>
            )}
        </>
    );
}
