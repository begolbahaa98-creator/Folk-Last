import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { closePool, ensureSchemaAndSeed } from '../server/db.ts';
import { hashPassword } from '../server/lib/session.ts';

interface ParsedArgs {
  email: string | null;
  password: string | null;
  revoke: boolean;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  let email: string | null = process.env.ADMIN_EMAIL?.trim() || null;
  let password: string | null = process.env.ADMIN_PASSWORD?.trim() || null;
  let revoke = false;

  for (const arg of argv) {
    if (arg === '--revoke') {
      revoke = true;
    } else if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length).trim();
    } else if (arg.startsWith('--password=')) {
      password = arg.slice('--password='.length);
    } else if (!arg.startsWith('--') && arg.includes('@') && !email) {
      email = arg.trim();
    }
  }

  return { email, password, revoke };
}

async function main() {
  const { email, password, revoke } = parseCliArgs(process.argv.slice(2));

  if (!email) {
    console.error(
      'Usage: npm run admin:grant -- --email=organizer@example.com --password=StrongPassword [--revoke]\n' +
        'Or set ADMIN_EMAIL and ADMIN_PASSWORD in your environment.',
    );
    process.exit(1);
  }

  const pool = await ensureSchemaAndSeed();
  const normalizedEmail = email.trim().toLowerCase();

  if (revoke) {
    const res = await pool.query('DELETE FROM admins WHERE LOWER(email) = LOWER($1)', [
      normalizedEmail,
    ]);
    console.log(
      `Removed admin access for ${normalizedEmail} (rows deleted: ${res.rowCount ?? 0}).`,
    );
    return;
  }

  if (!password || password.length < 8) {
    console.error(
      'A password of at least 8 characters is required (--password=... or ADMIN_PASSWORD).',
    );
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);
  const existing = await pool.query<{ id: string }>(
    'SELECT id FROM admins WHERE LOWER(email) = LOWER($1) LIMIT 1',
    [normalizedEmail],
  );

  if (existing.rowCount && existing.rows[0]) {
    await pool.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [
      passwordHash,
      existing.rows[0].id,
    ]);
    console.log(`Updated Neon admin password for ${normalizedEmail} (id: ${existing.rows[0].id}).`);
  } else {
    const adminId = `admin-${randomUUID()}`;
    await pool.query(
      'INSERT INTO admins (id, email, password_hash, created_at) VALUES ($1, $2, $3, NOW())',
      [adminId, normalizedEmail, passwordHash],
    );
    console.log(`Created Neon admin user ${normalizedEmail} (id: ${adminId}).`);
  }
}

main()
  .catch((error) => {
    console.error('Failed to update Neon admin:', error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => {
    void closePool();
  });
