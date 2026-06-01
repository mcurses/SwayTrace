// pm2 process spec for the SwayTrace game server on quilton.
// Loaded by `pm2 startOrReload ecosystem.config.js` from deploy.sh.
module.exports = {
    apps: [
        {
            name: 'swaytrace',
            script: 'server.ts',
            interpreter: 'npx',
            interpreter_args: 'ts-node --transpile-only',
            cwd: '.',
            env: {
                NODE_ENV: 'production',
                PORT: 3001,
            },
            // Restart on crash, give it a beat between attempts.
            autorestart: true,
            min_uptime: '10s',
            max_restarts: 10,
            restart_delay: 2000,
            // Combined log file under the app dir; pm2 also writes to
            // ~/.pm2/logs but a local copy is easier to tail.
            out_file: './logs/swaytrace.out.log',
            error_file: './logs/swaytrace.err.log',
            merge_logs: true,
            time: true,
        },
    ],
};
