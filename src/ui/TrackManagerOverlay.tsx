import React, {useState, useEffect, useMemo, forwardRef} from 'react';
import {
    TextInput,
    Select,
    Button,
    Group,
    Stack,
    SimpleGrid,
    Card,
    Image,
    Text,
    Badge,
    ActionIcon,
    Menu,
    Skeleton,
    Notification,
    Tabs,
    Loader
} from '@mantine/core';
import {DataTable, DataTableSortStatus} from 'mantine-datatable';
import {
    IconSearch,
    IconSortAscending,
    IconSortDescending,
    IconPlus,
    IconUpload,
    IconDownload,
    IconTrash,
    IconCopy,
    IconEdit,
    IconPlayerPlay,
    IconGripVertical,
    IconX,
    IconDots,
    IconLink
} from '@tabler/icons-react';
import TrackData from '../components/Playfield/TrackData';
import {Integrations} from '../editor/Integrations';
import {Serializer} from '../editor/Serializer';
import {publishSharedTrack, listSharedTracksResult, fetchSharedTrack, localIdForShared, SharedTrackListItem} from '../net/TrackSharingClient';
import {getTrackThumb, clearThumbnailCache} from './trackThumbnails';
import {EDITOR_TO_WORLD_SCALE} from '../config/Scale';
import {isTouchDevice} from '../runtime/MobileEnv';
import {deleteConfirmMessage} from './trackManagerActions';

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

const CUSTOM_TRACK_ORDER_KEY = 'customTrackOrder';

/** Save a bundle; a failed save (storage full or unreadable) becomes an error the caller's catch reports. */
function saveOrThrow(bundle: Parameters<typeof Serializer.saveToLocalStorage>[0]): void {
    if (!Serializer.saveToLocalStorage(bundle)) {
        throw new Error('Track could not be saved: browser storage is full or unreadable');
    }
}

function getCustomTrackOrder(): string[] {
    try {
        const stored = localStorage.getItem(CUSTOM_TRACK_ORDER_KEY);
        return stored ? JSON.parse(stored) : [];
    } catch {
        return [];
    }
}

function setCustomTrackOrder(order: string[]): void {
    try {
        localStorage.setItem(CUSTOM_TRACK_ORDER_KEY, JSON.stringify(order));
    } catch (error) {
        console.error('Failed to save custom track order:', error);
    }
}


export function TrackManagerContent({onClose, currentTrack, actions}: TrackManagerProps) {
    const [tracks, setTracks] = useState<TrackRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [sortStatus, setSortStatus] = useState<DataTableSortStatus>({
        columnAccessor: 'displayName',
        direction: 'asc'
    });
    const [selectedRecords, setSelectedRecords] = useState<TrackRow[]>([]);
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

            const customOrder = getCustomTrackOrder();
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

            // Sort custom tracks by order
            customTracks.sort((a, b) => {
                const aIndex = customOrder.indexOf(a.id);
                const bIndex = customOrder.indexOf(b.id);
                if (aIndex === -1 && bIndex === -1) return a.displayName.localeCompare(b.displayName);
                if (aIndex === -1) return 1;
                if (bIndex === -1) return -1;
                return aIndex - bIndex;
            });

            // Update order with any new tracks
            const newOrder = customTracks.map(t => t.id);
            if (JSON.stringify(newOrder) !== JSON.stringify(customOrder)) {
                setCustomTrackOrder(newOrder);
            }

            // Community tracks that aren't already cached locally
            const communityRows: TrackRow[] = community
                .filter(item => !TrackData.tracks.some((t: any) => t.name === localIdForShared(item.id)))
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
    // Every action takes its targets explicitly. A row menu passes its own
    // record; the toolbar passes nothing and falls back to the ticked rows.
    // (Calling setSelectedRecords and then reading selectedRecords in the
    // same click read the PREVIOUS selection: Delete on row B deleted row A.)
    async function handleLoad(targets: TrackRow[] = selectedRecords) {
        if (targets.length !== 1) return;
        const track = targets[0];

        if (track.type === 'community' && track.sharedId) {
            // Fetch the bundle, save locally as shared_<id>, then load by local name.
            try {
                const bundle = await fetchSharedTrack(track.sharedId);
                if (!bundle) {
                    showNotification('error', 'Failed to fetch community track');
                    return;
                }
                const localName = localIdForShared(track.sharedId);
                const localBundle = { ...bundle, id: localName, updatedAt: Date.now() };
                saveOrThrow(localBundle);
                TrackData.refreshCustomTracks();
                actions.loadTrack(localName);
                onClose();
                showNotification('success', `Loaded community track: ${track.displayName}`);
            } catch (error) {
                console.error('Failed to load community track:', error);
                showNotification('error', 'Failed to load community track');
            }
            return;
        }

        actions.loadTrack(track.name);
        onClose();
        showNotification('success', `Loaded track: ${track.displayName}`);
    }

    async function handleRename(targets: TrackRow[] = selectedRecords) {
        if (targets.length !== 1 || targets[0].type !== 'custom') return;

        const track = targets[0];
        const newName = prompt('Enter new name:', track.displayName);
        if (!newName || newName.trim() === track.displayName) return;

        try {
            const bundle = Integrations.getCustomTrackBundle(track.id);
            if (!bundle) throw new Error('Track bundle not found');

            bundle.name = newName.trim();
            bundle.updatedAt = Date.now();

            saveOrThrow(bundle);
            TrackData.refreshCustomTracks();
            clearThumbnailCache(track.id);

            await loadTracks();
            showNotification('success', 'Track renamed successfully');
        } catch (error) {
            console.error('Failed to rename track:', error);
            showNotification('error', 'Failed to rename track');
        }
    }

    async function handleDelete(targets: TrackRow[] = selectedRecords) {
        const customTracks = targets.filter(t => t.type === 'custom');
        if (customTracks.length === 0) return;

        const confirmed = confirm(deleteConfirmMessage(customTracks.map(t => t.displayName)));
        if (!confirmed) return;

        try {
            for (const track of customTracks) {
                Serializer.deleteFromLocalStorage(track.id);
                clearThumbnailCache(track.id);
            }

            // Update custom order
            const currentOrder = getCustomTrackOrder();
            const deletedIds = customTracks.map(t => t.id);
            const newOrder = currentOrder.filter(id => !deletedIds.includes(id));
            setCustomTrackOrder(newOrder);

            TrackData.refreshCustomTracks();

            // If current session track was deleted, load default
            if (deletedIds.includes(currentTrack)) {
                actions.loadTrack('bounds2');
            }

            await loadTracks();
            setSelectedRecords([]);
            showNotification('success', `Deleted ${customTracks.length} track(s)`);
        } catch (error) {
            console.error('Failed to delete tracks:', error);
            showNotification('error', 'Failed to delete tracks');
        }
    }

    async function handleDuplicate(targets: TrackRow[] = selectedRecords) {
        const customTracks = targets.filter(t => t.type === 'custom');
        if (customTracks.length === 0) return;

        try {
            const currentOrder = getCustomTrackOrder();
            const newIds: string[] = [];

            for (const track of customTracks) {
                const bundle = Integrations.getCustomTrackBundle(track.id);
                if (!bundle) continue;

                const newBundle = JSON.parse(JSON.stringify(bundle));
                newBundle.id = 'imported_' + Math.random().toString(36).substr(2, 9);
                newBundle.name = `Copy of ${bundle.name}`;
                newBundle.createdAt = Date.now();
                newBundle.updatedAt = Date.now();

                saveOrThrow(newBundle);
                newIds.push(newBundle.id);
            }

            // Add new tracks to top of order
            setCustomTrackOrder([...newIds, ...currentOrder]);
            TrackData.refreshCustomTracks();

            await loadTracks();
            showNotification('success', `Duplicated ${customTracks.length} track(s)`);
        } catch (error) {
            console.error('Failed to duplicate tracks:', error);
            showNotification('error', 'Failed to duplicate tracks');
        }
    }

    async function handleExport(targets: TrackRow[] = selectedRecords) {
        if (targets.length === 0) return;

        try {
            for (const track of targets) {
                if (track.type === 'custom') {
                    const bundle = Integrations.getCustomTrackBundle(track.id);
                    if (bundle) {
                        Serializer.exportToFile(bundle);
                    }
                } else {
                    // Export built-in as bundle
                    const bundle = Serializer.createEmptyBundle();
                    bundle.name = track.displayName;
                    bundle.background = track.background;
                    bundle.mapSize = track.mapSize || {width: 5000, height: 4000};

                    // Convert bounds back to editor units
                    bundle.manualBounds = track.bounds.map(ring =>
                        ring.map(point => [point[0] / EDITOR_TO_WORLD_SCALE, point[1] / EDITOR_TO_WORLD_SCALE])
                    );

                    Serializer.exportToFile(bundle);
                }
            }
            showNotification('success', `Exported ${targets.length} track(s)`);
        } catch (error) {
            console.error('Failed to export tracks:', error);
            showNotification('error', 'Failed to export tracks');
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
                const currentOrder = getCustomTrackOrder();
                const newIds: string[] = [];

                for (const file of Array.from(files)) {
                    const bundle = await Serializer.importFromFile(file);
                    saveOrThrow(bundle);
                    newIds.push(bundle.id);
                }

                // Add imported tracks to top of order
                setCustomTrackOrder([...newIds, ...currentOrder]);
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

    async function handleOpenInEditor(targets: TrackRow[] = selectedRecords) {
        if (targets.length !== 1) return;

        const track = targets[0];

        if (track.type === 'custom') {
            actions.openEditor(track.id);
            onClose();
        } else {
            // Convert built-in to custom first
            try {
                const bundle = Serializer.createEmptyBundle();
                bundle.name = `${track.displayName} (Custom)`;
                bundle.background = track.background;
                bundle.mapSize = track.mapSize || {width: 5000, height: 4000};

                // Convert bounds back to editor units
                bundle.manualBounds = track.bounds.map(ring =>
                    ring.map(point => [point[0] / EDITOR_TO_WORLD_SCALE, point[1] / EDITOR_TO_WORLD_SCALE])
                );

                saveOrThrow(bundle);

                // Add to order
                const currentOrder = getCustomTrackOrder();
                setCustomTrackOrder([bundle.id, ...currentOrder]);

                TrackData.refreshCustomTracks();

                actions.openEditor(bundle.id);
                onClose();

                showNotification('success', 'Converted to custom track and opened in editor');
            } catch (error) {
                console.error('Failed to convert track:', error);
                showNotification('error', 'Failed to convert track');
            }
        }
    }

    async function handleShare(record?: TrackRow) {
        // E30.4 — accept an optional explicit row so the per-row menu
        // action can publish without first selecting the row.
        const target = record ?? selectedRecords[0];
        if (!target || target.type !== 'custom') return;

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

            // Add to top of order
            const currentOrder = getCustomTrackOrder();
            setCustomTrackOrder([bundle.id, ...currentOrder]);

            TrackData.refreshCustomTracks();

            actions.openEditor(bundle.id);
            onClose();

            showNotification('success', 'Created new track');
        } catch (error) {
            console.error('Failed to create new track:', error);
            showNotification('error', 'Failed to create new track');
        }
    }


    const canLoad = selectedRecords.length === 1;
    const canRename = selectedRecords.length === 1 && selectedRecords[0].type === 'custom';
    const canDelete = selectedRecords.some(t => t.type === 'custom');
    const canDuplicate = selectedRecords.some(t => t.type === 'custom');
    const canExport = selectedRecords.length > 0;
    const canOpenInEditor = selectedRecords.length === 1;
    const canShare = selectedRecords.length === 1 && selectedRecords[0].type === 'custom';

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

            <Stack gap="md" style={{padding: '0 1rem 1rem'}}>
                {/* Toolbar */}
                <Group gap="sm">
                    <TextInput
                        placeholder="Search tracks..."
                        leftSection={<IconSearch size={16}/>}
                        value={search}
                        onChange={(e) => setSearch(e.currentTarget.value)}
                        style={{flex: 1}}
                    />

                    <Select
                        placeholder="Sort by"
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
                            {value: 'updatedAt-desc', label: 'Updated ↓'},
                            {value: 'updatedAt-asc', label: 'Updated ↑'},
                            {value: 'type-asc', label: 'Type ↑'},
                            {value: 'type-desc', label: 'Type ↓'},
                        ]}
                    />
                </Group>

                {/* Action Buttons */}
                <Group gap="sm">
                    <Button leftSection={<IconPlus size={16}/>} onClick={handleCreateNew}>
                        New
                    </Button>
                    <Button leftSection={<IconUpload size={16}/>} onClick={handleImport}>
                        Import
                    </Button>
                    <Button leftSection={<IconDownload size={16}/>} disabled={!canExport} onClick={() => handleExport()}>
                        Export
                    </Button>
                    <Button leftSection={<IconPlayerPlay size={16}/>} disabled={!canLoad} onClick={() => handleLoad()}>
                        Load
                    </Button>
                    <Button leftSection={<IconEdit size={16}/>} disabled={!canOpenInEditor} onClick={() => handleOpenInEditor()}>
                        Edit
                    </Button>
                    <Button leftSection={<IconEdit size={16}/>} disabled={!canRename} onClick={() => handleRename()}>
                        Rename
                    </Button>
                    <Button leftSection={<IconCopy size={16}/>} disabled={!canDuplicate} onClick={() => handleDuplicate()}>
                        Duplicate
                    </Button>
                    <Button leftSection={<IconLink size={16}/>} disabled={!canShare} onClick={() => handleShare()}>
                        Share
                    </Button>
                    <Button leftSection={<IconSearch size={16}/>} loading={communityLoading} onClick={handleBrowseCommunity}>
                        Browse Community
                    </Button>
                    <Button leftSection={<IconTrash size={16}/>} disabled={!canDelete} onClick={() => handleDelete()} color="red">
                        Delete
                    </Button>
                </Group>

                {/* Thumbnails Grid */}
                <SimpleGrid cols={4} spacing="sm" style={{marginBottom: '1rem'}}>
                    {filteredTracks.slice(0, 12).map(track => (
                        <Card key={track.id} padding="xs" withBorder style={{cursor: 'pointer'}}
                              data-testid={`track-card-${track.id}`}
                              data-selected={selectedRecords[0]?.id === track.id ? 'true' : 'false'}
                              onClick={() => setSelectedRecords([track])}>
                            <Card.Section>
                                {thumbnails[track.id] ? (
                                    <Image src={thumbnails[track.id]} height={120} alt={track.displayName}/>
                                ) : (
                                    <Skeleton height={120}/>
                                )}
                            </Card.Section>
                            <Text size="sm" fw={500} lineClamp={1} mt="xs">
                                {track.displayName}
                            </Text>
                            <Group gap={4} mt={4}>
                                <Badge size="xs" color={track.type === 'custom' ? 'blue' : 'gray'}>
                                    {track.type}
                                </Badge>
                                <Badge size="xs" variant="outline">
                                    {track.background}
                                </Badge>
                            </Group>
                        </Card>
                    ))}
                </SimpleGrid>

                {/* Data Table */}
                <DataTable
                    withTableBorder={true}
                    borderRadius="sm"
                    withColumnBorders
                    striped
                    highlightOnHover
                    records={filteredTracks}
                    selectedRecords={selectedRecords}
                    onSelectedRecordsChange={(records) => setSelectedRecords(records as TrackRow[])}
                    sortStatus={sortStatus}
                    onSortStatusChange={(status) => setSortStatus(status as DataTableSortStatus)}
                    columns={[
                        {
                            accessor: 'drag',
                            title: '',
                            width: 30,
                            sortable: false,
                            render: (record: TrackRow) => (
                                record.type === 'custom' ? (
                                    <ActionIcon size="sm" variant="subtle" style={{ cursor: 'grab' }}>
                                        <IconGripVertical size={16}/>
                                    </ActionIcon>
                                ) : null
                            )
                        },
                        {
                            accessor: 'thumbnail',
                            title: '',
                            width: 50,
                            sortable: false,
                            render: (record: TrackRow) => (
                                thumbnails[record.id] ? (
                                    <Image src={thumbnails[record.id]} width={40} height={30}/>
                                ) : (
                                    <Skeleton width={40} height={30}/>
                                )
                            )
                        },
                        {accessor: 'displayName', title: 'Name', sortable: true},
                        {
                            accessor: 'name',
                            title: 'ID',
                            sortable: false,
                            render: (record: TrackRow) => (
                                <span style={{fontSize: '0.8em', color: '#666'}}>{record.name}</span>
                            )
                        },
                        {
                            accessor: 'type',
                            title: 'Type',
                            sortable: true,
                            render: (record: TrackRow) => (
                                <Badge size="sm" color={record.type === 'custom' ? 'blue' : 'gray'}>
                                    {record.type}
                                </Badge>
                            )
                        },
                        {
                            accessor: 'updatedAt',
                            title: 'Updated',
                            sortable: true,
                            render: (record: TrackRow) => (
                                record.updatedAt ? new Date(record.updatedAt as number).toLocaleDateString() : '-'
                            )
                        },
                        {accessor: 'background', title: 'Background', sortable: false},
                        {
                            accessor: 'actions',
                            title: '',
                            width: 50,
                            sortable: false,
                            render: (record: TrackRow) => (
                                <Menu>
                                    <Menu.Target>
                                        <ActionIcon size="sm">
                                            <IconDots size={16}/>
                                        </ActionIcon>
                                    </Menu.Target>
                                    <Menu.Dropdown>
                                        <Menu.Item leftSection={<IconPlayerPlay size={14}/>} onClick={() => {
                                            setSelectedRecords([record]);
                                            handleLoad([record]);
                                        }}>
                                            Load
                                        </Menu.Item>
                                        <Menu.Item leftSection={<IconEdit size={14}/>} onClick={() => {
                                            setSelectedRecords([record]);
                                            handleOpenInEditor([record]);
                                        }}>
                                            Edit
                                        </Menu.Item>
                                        {record.type === 'custom' && (
                                            <>
                                                <Menu.Item leftSection={<IconLink size={14}/>} onClick={() => {
                                                    handleShare(record);
                                                }}>
                                                    Publish to server
                                                </Menu.Item>
                                                <Menu.Item leftSection={<IconEdit size={14}/>} onClick={() => {
                                                    setSelectedRecords([record]);
                                                    handleRename([record]);
                                                }}>
                                                    Rename
                                                </Menu.Item>
                                                <Menu.Item leftSection={<IconCopy size={14}/>} onClick={() => {
                                                    setSelectedRecords([record]);
                                                    handleDuplicate([record]);
                                                }}>
                                                    Duplicate
                                                </Menu.Item>
                                                <Menu.Item leftSection={<IconTrash size={14}/>} color="red" onClick={() => {
                                                    setSelectedRecords([record]);
                                                    handleDelete([record]);
                                                }}>
                                                    Delete
                                                </Menu.Item>
                                            </>
                                        )}
                                        <Menu.Item leftSection={<IconDownload size={14}/>} onClick={() => {
                                            setSelectedRecords([record]);
                                            handleExport([record]);
                                        }}>
                                            Export
                                        </Menu.Item>
                                    </Menu.Dropdown>
                                </Menu>
                            )
                        },
                    ]}
                    fetching={loading}
                />
            </Stack>
                </Tabs.Panel>
            </Tabs>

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
