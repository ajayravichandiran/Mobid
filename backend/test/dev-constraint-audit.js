// Run only after explicit approval to connect to the development database.
// This runner prints catalog metadata only and never prints connection settings.
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const host = process.env.PGHOST;
const database = process.env.PGDATABASE;
const port = Number(process.env.PGPORT);
if (!['127.0.0.1', 'localhost', '::1'].includes(host) || database !== 'bidmob_db' || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Audit refused: expected a configured local bidmob_db connection.');
  process.exitCode = 1;
} else {
  const client = new pg.Client({
    host, port, database,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    connectionTimeoutMillis: 5000,
    options: '-c default_transaction_read_only=on -c statement_timeout=15000',
  });
  try {
    await client.connect();
    const sql = (await readFile(new URL('./dev-constraint-audit.sql', import.meta.url), 'utf8'))
      .replace(/^\\set ON_ERROR_STOP on\s*$/m, '');
    const results = await client.query(sql);
    const statements = Array.isArray(results) ? results : [results];
    for (const statement of statements) {
      if (statement.command === 'SELECT') console.log(JSON.stringify(statement.rows, null, 2));
    }
  } catch {
    // Database errors can contain connection or server details: keep them private.
    console.error('Read-only catalog audit failed; no catalog results reported.');
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
