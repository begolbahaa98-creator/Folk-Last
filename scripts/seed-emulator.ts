import { getDb } from '../functions/src/firebase.js';
import { hashTeamCode, normalizeTeamCode } from '../functions/src/lib/codes.js';
import { SEED_PRODUCTS_DATA, SEED_SETTINGS_DATA } from '../src/data/seedCatalog';

const SAMPLE_TEAM_CODE = 'AL-RALLY-DEV-2026';

async function seedEmulator() {
  if (!process.env.GCLOUD_PROJECT) {
    process.env.GCLOUD_PROJECT = 'demo-al-rally';
  }
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  }

  const db = getDb();
  const now = new Date();

  await db
    .collection('settings')
    .doc('global')
    .set({
      ...SEED_SETTINGS_DATA,
      updatedAt: now,
    });

  const batch = db.batch();

  for (const item of SEED_PRODUCTS_DATA) {
    const prodRef = db.collection('products').doc(item.id);
    const invRef = db.collection('inventory').doc(item.id);

    batch.set(prodRef, {
      id: item.id,
      name: item.name,
      description: item.description,
      category: item.category,
      price: item.price,
      maxPerOrder: item.maxPerOrder,
      active: item.active,
      sortOrder: item.sortOrder,
      imageKey: item.imageKey,
      imageUrl: null,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(invRef, {
      productId: item.id,
      stock: item.initialStock,
      initialStock: item.initialStock,
      updatedAt: now,
    });
  }

  const sampleTeamId = 'team-eagles-dev';
  batch.set(db.collection('teams').doc(sampleTeamId), {
    id: sampleTeamId,
    name: 'طليعة النسور',
    active: true,
    balance: 600,
    missionsCompleted: 2,
    purchasesCompleted: 1,
    lastOrderAt: null,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(db.collection('teams').doc(sampleTeamId).collection('private').doc('security'), {
    codeHash: hashTeamCode(normalizeTeamCode(SAMPLE_TEAM_CODE)),
    failedAttempts: 0,
    lastFailedAt: null,
    lockoutUntil: null,
    updatedAt: now,
  });

  batch.set(db.collection('leaderboard').doc('summary'), {
    entries: [
      {
        teamId: sampleTeamId,
        teamName: 'طليعة النسور',
        arkLevel: 2,
        missionsCompleted: 2,
      },
    ],
    updatedAt: now,
  });

  await batch.commit();
  console.log(
    `Seeded ${SEED_PRODUCTS_DATA.length} Arabic products, settings, and sample team. Code: ${SAMPLE_TEAM_CODE}`,
  );
}

void seedEmulator();
