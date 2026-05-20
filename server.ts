const express = require('express');
const http = require('http');
const cors = require('cors');
const WS = require('ws');
const protobuf = require('protobufjs');
const { performance: perfHooks } = require('perf_hooks');

const app = express();
const server = http.createServer(app);

app.use(cors());

const wss = new WS.Server({ server, path: '/ws' });

let PlayerState = null;
const seqMap = new Map(); // WebSocket -> sequence number

protobuf.load(require('path').join(__dirname, 'src', 'assets', 'player.proto'), (err, root) => {
    if (err) {
        console.error("Failed to load protobuf:", err);
        process.exit(1);
    }
    PlayerState = root.lookupType("PlayerState");
});

wss.on('connection', (ws) => {
    const iv = setInterval(() => { if (ws.readyState === WS.OPEN) ws.ping(); }, 30000);
    seqMap.set(ws, 0);

    ws.on('close', () => {
        clearInterval(iv);
        seqMap.delete(ws);
    });

    ws.on('message', (data) => {
        if (!PlayerState) {
            console.error("PlayerState not loaded yet");
            return;
        }

        try {
            const buffer = new Uint8Array(data);
            const message = PlayerState.decode(buffer);
            const playerState = PlayerState.toObject(message, {
                longs: String,
                enums: String,
                bytes: String,
            });

            const tServerMs = Math.floor(perfHooks.now());
            const seq = seqMap.get(ws) + 1;
            seqMap.set(ws, seq);

            playerState.tServerMs = tServerMs;
            playerState.seq = seq;

            const stampedMessage = PlayerState.create(playerState);
            const stampedBuffer = PlayerState.encode(stampedMessage).finish();

            wss.clients.forEach((client) => {
                if (client.readyState === WS.OPEN) {
                    client.send(stampedBuffer);
                }
            });
        } catch (error) {
            console.error('Error processing message:', error);
        }
    });

    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
    });
});

app.get('/healthz', (_req, res) => res.send('ok'));

server.listen(3000, () => {
    console.log('Listening on port 3000');
});
