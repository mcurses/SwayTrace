#!/usr/bin/env node
// E60.6 — consistent copy of one live sqlite database.
//
// Uses sqlite's online backup (the same mechanism as the sqlite3 shell's
// `.backup`): it reads through the database engine, so the copy is one
// complete file even while the server is writing and its recent changes
// still sit in the -wal file. A plain file copy or tar of db + -wal + -shm
// can capture them at different moments and produce a broken database.
//
//   node backup-db.js <source.db> <dest.db>
const path = require('node:path');
const Database = require(path.join(__dirname, '..', '..', 'node_modules', 'better-sqlite3'));

const [source, dest] = process.argv.slice(2);
if (!source || !dest) {
    console.error('usage: backup-db.js <source.db> <dest.db>');
    process.exit(2);
}
const db = new Database(source, { readonly: true, fileMustExist: true });
db.backup(dest)
    .then(() => {
        db.close();
        // The copy inherits WAL mode; switch it to a single plain file so
        // the backup carries no -wal/-shm siblings. The server turns WAL
        // back on when it opens a restored database.
        const check = new Database(dest);
        check.pragma('journal_mode = DELETE');
        const result = check.pragma('integrity_check', { simple: true });
        check.close();
        if (result !== 'ok') {
            console.error(`backup-db: ${dest} failed its integrity check: ${result}`);
            process.exit(1);
        }
    })
    .catch((err) => {
        console.error(`backup-db: ${source}: ${err && err.message ? err.message : err}`);
        process.exit(1);
    });
