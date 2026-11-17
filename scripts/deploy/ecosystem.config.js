// pm2 process spec for the SwayTrace game server on quilton.
// Loaded by `pm2 startOrReload ecosystem.config.js` from deploy.sh.
//
// E65.8 — `npm run deploy` copies this file over the host's copy every
// time, so secrets must NOT be written here. They live in a settings file
// on the host that the deploy never touches:
//   ~/.config/swaytrace/swaytrace.env   (chmod 600; KEY=VALUE per line)
// or wherever SWAYTRACE_ENV_FILE points. Each pm2 load reads it again, so
// after editing it run:
//   cd ~/code/swaytrace && pm2 startOrReload ecosystem.config.js --update-env
// The full walk-through is docs/sign-in-setup.md.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ENV_FILE = process.env.SWAYTRACE_ENV_FILE
    || path.join(os.homedir(), '.config', 'swaytrace', 'swaytrace.env');

/** KEY=VALUE lines; `#` comments, blank lines, `export ` and quotes allowed. */
function readHostSettings(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return {}; }
    const out = {};
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim().replace(/^export\s+/, '');
        if (!line || line.startsWith('#')) continue;
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
        if (!m) continue;
        let value = m[2].trim();
        if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
            value = value.slice(1, -1);
        }
        out[m[1]] = value;
    }
    return out;
}

module.exports = {
    apps: [
        {
            name: 'swaytrace',
            script: 'server.ts',
            interpreter: 'npx',
            interpreter_args: 'ts-node --transpile-only',
            cwd: '.',
            // Defaults first, then the host settings file; production
            // cannot be switched off from the file.
            env: {
                PORT: 3001,
                ...readHostSettings(ENV_FILE),
                NODE_ENV: 'production',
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
