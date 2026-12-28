
import 'dotenv/config';
import { Pool } from 'pg';

const connectionString = process.env.DATABASE_URL?.trim();
const connectionConfig = connectionString
  ? { connectionString }
  : {
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT || 5432),
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE,
    };
const sslEnabled = process.env.PGSSL?.trim().toLowerCase() === 'true';

const pool = new Pool({
  ...connectionConfig,
  ...(sslEnabled ? { ssl: true } : {}),
  connectionTimeoutMillis: 5000
});

export default pool;
