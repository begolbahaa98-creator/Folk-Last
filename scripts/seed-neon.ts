import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { closePool, ensureSchemaAndSeed, NEON_TARGET } from '../server/db.ts';
import { hashTeamCode, normalizeTeamCode } from '../server/lib/codes.ts';

const SAMPLE_TEAM_CODE = 'AL-RALLY-DEV-2026';

async function seedNeon() {
  const withSampleTeam = process.argv.includes('--with-sample-team');
  const pool = await ensureSchemaAndSeed();

  if (withSampleTeam) {
    const sampleTeamId = 'team-eagles-dev';
    const existing = await pool.query('SELECT id FROM teams WHERE id = $1 LIMIT 1', [sampleTeamId]);
    if (existing.rowCount === 0) {
      await pool.query(
        `INSERT INTO teams (
          id, name, active, balance, missions_completed, purchases_completed,
          last_order_at, created_at, updated_at
        ) VALUES ($1, 'طليعة النسور', TRUE, 600, 2, 1, NULL, NOW(), NOW())`,
        [sampleTeamId],
      );
      await pool.query(
        `INSERT INTO team_security (
          team_id, code_hash, failed_attempts, last_failed_at, lockout_until, updated_at
        ) VALUES ($1, $2, 0, NULL, NULL, NOW())`,
        [sampleTeamId, hashTeamCode(normalizeTeamCode(SAMPLE_TEAM_CODE))],
      );
      await pool.query(
        `INSERT INTO ledger (
          id, team_id, type, amount, reason, order_id, created_by, created_at
        ) VALUES ($1, $2, 'initial', 600, 'رصيد مبدئي للتجربة', NULL, 'seed-script', NOW())`,
        [randomUUID(), sampleTeamId],
      );
      console.log(`Inserted sample dev team (${sampleTeamId}) with code: ${SAMPLE_TEAM_CODE}`);
    } else {
      console.log(`Sample dev team (${sampleTeamId}) already exists.`);
    }
  }

  console.log(
    `Neon schema & catalog seed ready (target project ${NEON_TARGET.projectId} / org ${NEON_TARGET.orgId}).`,
  );
}

seedNeon()
  .catch((error) => {
    console.error('Failed to seed Neon:', error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => {
    void closePool();
  });
