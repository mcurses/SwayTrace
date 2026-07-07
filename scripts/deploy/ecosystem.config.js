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
                // E56 — OAuth + admin. Fill these on the host (do NOT
                // commit real secrets); the server warns + falls back to
                // a per-boot auth secret if SWAYTRACE_AUTH_SECRET is
                // unset (logins then reset on every restart).
                // SWAYTRACE_AUTH_SECRET: '<64+ random hex>',
                // DISCORD_CLIENT_ID: '<from the Discord developer portal>',
                // DISCORD_CLIENT_SECRET: '<from the Discord developer portal>',
                // ADMIN_DISCORD_IDS: '<your Discord user id>',
                // Optional GitHub provider:
                // GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '',
                // SWAYTRACE_PUBLIC_URL: 'https://cars.puhoy.net',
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
