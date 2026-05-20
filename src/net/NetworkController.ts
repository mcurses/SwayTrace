import Player, { TrailStamp } from "../components/Player/Player";
import { Snapshot } from "./SnapshotBuffer";
import { ParticleSystem } from "../particles/ParticleSystem";
import { NetworkClient, NetworkClientCallbacks } from "./NetworkClient";

// Render remote players slightly in the past so interpolation has future snapshots available.
export const REMOTE_INTERPOLATION_DELAY_MS = 100;

/**
 * NetworkController owns the network lifecycle for the client. Game.ts consumes
 * the read-only view (remote player snapshots, server time) and emits input via
 * sendInput(). The transport (WebSocket framing) lives one layer down in
 * NetworkClient → ServerConnection.
 *
 * In E02 this is a thin wrapper around the existing NetworkClient. Stories 2.2
 * and 2.3 collapse the transport layer and extract visual-effects ownership.
 */
export class NetworkController {
    private readonly client: NetworkClient;
    private particleSystem: ParticleSystem | null = null;

    constructor(callbacks: NetworkClientCallbacks) {
        this.client = new NetworkClient(callbacks);
    }

    async start(): Promise<void> {
        return this.client.connect();
    }

    stop(): void {
        // No-op for now; ServerConnection lifecycle is owned by NetworkClient.
        // E04 will reintroduce explicit close if reconnect logic is added.
    }

    sendInput(player: Player): void {
        // Today this still sends a PlayerState. The name signals E04's direction
        // (client sends intent, not authoritative state).
        this.client.sendUpdate(player);
    }

    getServerTime(): number {
        return this.client.serverNowMs();
    }

    setParticleSystem(particleSystem: ParticleSystem): void {
        this.particleSystem = particleSystem;
        this.client.setParticleSystem(particleSystem);
    }

    get connected(): boolean {
        return this.client.connected;
    }

    get socketId(): string {
        return this.client.socketId;
    }
}
