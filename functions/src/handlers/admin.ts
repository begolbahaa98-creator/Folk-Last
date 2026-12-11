import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  COLLECTIONS,
  LEADERBOARD_DOC_ID,
  SETTINGS_DOC_ID,
  TEAM_PRIVATE_DOC_ID,
} from '../constants.js';
import { computeArkLevel } from '../lib/arkProgress.js';
import { buildAuditLogEntry } from '../lib/audit.js';
import { generateTeamCode, hashTeamCode, normalizeTeamCode } from '../lib/codes.js';
import {
  getCachedSettings,
  getDefaultSettings,
  invalidateSettingsCache,
} from '../lib/settingsCache.js';
import {
  AdjustCreditSchema,
  BulkImportProductsSchema,
  CancelOrderSchema,
  CreateTeamSchema,
  RegenerateTeamCodeSchema,
  SetProductActiveSchema,
  SetStoreOpenSchema,
  SetTeamActiveSchema,
  UpdateOrderStatusSchema,
  UpdateTeamNameSchema,
  UpsertProductSchema,
  parseInput,
  requireAdmin,
  type AuthContextLike,
} from '../lib/validators.js';

interface LeaderboardRow {
  teamId: string;
  teamName: string;
  arkLevel: number;
  missionsCompleted: number;
}

function upsertLeaderboardRow(rows: LeaderboardRow[], nextRow: LeaderboardRow): LeaderboardRow[] {
  const filtered = rows.filter((row) => row.teamId !== nextRow.teamId);
  filtered.push(nextRow);
  filtered.sort((a, b) => {
    if (b.arkLevel !== a.arkLevel) return b.arkLevel - a.arkLevel;
    if (b.missionsCompleted !== a.missionsCompleted) {
      return b.missionsCompleted - a.missionsCompleted;
    }
    return a.teamName.localeCompare(b.teamName, 'ar');
  });
  return filtered;
}

export async function handleCreateTeam(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(CreateTeamSchema, rawData);

  const plaintextCode = generateTeamCode();
  const codeHash = hashTeamCode(normalizeTeamCode(plaintextCode));

  const teamRef = deps.db.collection(COLLECTIONS.TEAMS).doc();
  const teamId = teamRef.id;
  const securityRef = teamRef.collection(COLLECTIONS.TEAM_PRIVATE).doc(TEAM_PRIVATE_DOC_ID);
  const leaderboardRef = deps.db.collection(COLLECTIONS.LEADERBOARD).doc(LEADERBOARD_DOC_ID);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();
  const ledgerRef = deps.db.collection(COLLECTIONS.LEDGER).doc();

  await deps.db.runTransaction(async (tx) => {
    const leaderboardSnap = await tx.get(leaderboardRef);
    const nowTs = Timestamp.now();

    const existingEntries = Array.isArray(leaderboardSnap.get('entries'))
      ? (leaderboardSnap.get('entries') as LeaderboardRow[])
      : [];

    tx.set(teamRef, {
      id: teamId,
      name: input.name,
      active: input.active,
      balance: input.initialBalance,
      missionsCompleted: 0,
      purchasesCompleted: 0,
      lastOrderAt: null,
      createdAt: nowTs,
      updatedAt: nowTs,
    });

    tx.set(securityRef, {
      codeHash,
      failedAttempts: 0,
      lastFailedAt: null,
      lockoutUntil: null,
      updatedAt: nowTs,
    });

    if (input.initialBalance > 0) {
      tx.set(ledgerRef, {
        id: ledgerRef.id,
        teamId,
        type: 'initial',
        amount: input.initialBalance,
        reason: 'رصيد افتتاحي للفريق',
        orderId: null,
        createdBy: admin.uid,
        createdAt: nowTs,
      });
    }

    const updatedEntries = upsertLeaderboardRow(existingEntries, {
      teamId,
      teamName: input.name,
      arkLevel: 0,
      missionsCompleted: 0,
    });

    tx.set(leaderboardRef, {
      entries: updatedEntries,
      updatedAt: nowTs,
    });

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'createTeam',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'team',
        targetId: teamId,
        details: {
          name: input.name,
          initialBalance: input.initialBalance,
          active: input.active,
        },
        createdAt: nowTs,
      }),
    );
  });

  return {
    teamId,
    name: input.name,
    active: input.active,
    balance: input.initialBalance,
    code: plaintextCode,
  };
}

export async function handleRegenerateTeamCode(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(RegenerateTeamCodeSchema, rawData);

  const plaintextCode = generateTeamCode();
  const codeHash = hashTeamCode(normalizeTeamCode(plaintextCode));

  const teamRef = deps.db.collection(COLLECTIONS.TEAMS).doc(input.teamId);
  const securityRef = teamRef.collection(COLLECTIONS.TEAM_PRIVATE).doc(TEAM_PRIVATE_DOC_ID);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  await deps.db.runTransaction(async (tx) => {
    const teamSnap = await tx.get(teamRef);
    if (!teamSnap.exists) {
      throw new HttpsError('not-found', 'الفريق غير موجود.');
    }

    const nowTs = Timestamp.now();
    tx.set(securityRef, {
      codeHash,
      failedAttempts: 0,
      lastFailedAt: null,
      lockoutUntil: null,
      updatedAt: nowTs,
    });

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'regenerateTeamCode',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'team',
        targetId: input.teamId,
        details: {
          teamName: teamSnap.get('name'),
        },
        createdAt: nowTs,
      }),
    );
  });

  return {
    teamId: input.teamId,
    code: plaintextCode,
  };
}

export async function handleSetTeamActive(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(SetTeamActiveSchema, rawData);

  const teamRef = deps.db.collection(COLLECTIONS.TEAMS).doc(input.teamId);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  await deps.db.runTransaction(async (tx) => {
    const teamSnap = await tx.get(teamRef);
    if (!teamSnap.exists) {
      throw new HttpsError('not-found', 'الفريق غير موجود.');
    }

    const nowTs = Timestamp.now();
    tx.update(teamRef, {
      active: input.active,
      updatedAt: nowTs,
    });

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'setTeamActive',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'team',
        targetId: input.teamId,
        details: {
          teamName: teamSnap.get('name'),
          active: input.active,
        },
        createdAt: nowTs,
      }),
    );
  });

  return {
    teamId: input.teamId,
    active: input.active,
  };
}

export async function handleUpdateTeamName(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(UpdateTeamNameSchema, rawData);

  const teamRef = deps.db.collection(COLLECTIONS.TEAMS).doc(input.teamId);
  const leaderboardRef = deps.db.collection(COLLECTIONS.LEADERBOARD).doc(LEADERBOARD_DOC_ID);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  await deps.db.runTransaction(async (tx) => {
    const [teamSnap, leaderboardSnap] = await Promise.all([
      tx.get(teamRef),
      tx.get(leaderboardRef),
    ]);
    if (!teamSnap.exists) {
      throw new HttpsError('not-found', 'الفريق غير موجود.');
    }

    const previousName = String(teamSnap.get('name') ?? '');
    const nowTs = Timestamp.now();

    tx.update(teamRef, {
      name: input.name,
      updatedAt: nowTs,
    });

    const existingEntries = Array.isArray(leaderboardSnap.get('entries'))
      ? (leaderboardSnap.get('entries') as LeaderboardRow[])
      : [];
    const matchedRow = existingEntries.find((row) => row.teamId === input.teamId);
    if (matchedRow) {
      tx.set(leaderboardRef, {
        entries: upsertLeaderboardRow(existingEntries, {
          ...matchedRow,
          teamName: input.name,
        }),
        updatedAt: nowTs,
      });
    }

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'updateTeamName',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'team',
        targetId: input.teamId,
        details: {
          previousName,
          newName: input.name,
        },
        createdAt: nowTs,
      }),
    );
  });

  return {
    teamId: input.teamId,
    name: input.name,
  };
}

export async function handleAdjustCredit(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(AdjustCreditSchema, rawData);

  const entryType = input.type ?? (input.amount > 0 ? 'mission_reward' : 'manual_adjustment');

  const settings = await getCachedSettings(deps.db);
  const teamRef = deps.db.collection(COLLECTIONS.TEAMS).doc(input.teamId);
  const leaderboardRef = deps.db.collection(COLLECTIONS.LEADERBOARD).doc(LEADERBOARD_DOC_ID);
  const ledgerRef = deps.db.collection(COLLECTIONS.LEDGER).doc();
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  const result = await deps.db.runTransaction(async (tx) => {
    const [teamSnap, leaderboardSnap] = await Promise.all([
      tx.get(teamRef),
      tx.get(leaderboardRef),
    ]);

    if (!teamSnap.exists) {
      throw new HttpsError('not-found', 'الفريق غير موجود.');
    }

    const currentBalanceRaw = teamSnap.get('balance');
    const currentBalance =
      typeof currentBalanceRaw === 'number' && Number.isInteger(currentBalanceRaw)
        ? currentBalanceRaw
        : 0;

    const nextBalance = currentBalance + input.amount;
    if (!Number.isSafeInteger(nextBalance) || nextBalance < 0) {
      throw new HttpsError('failed-precondition', 'لا يمكن أن يصبح رصيد الفريق سالباً.');
    }

    const currentMissionsRaw = teamSnap.get('missionsCompleted');
    const currentMissions =
      typeof currentMissionsRaw === 'number' && Number.isInteger(currentMissionsRaw)
        ? currentMissionsRaw
        : 0;

    const currentPurchasesRaw = teamSnap.get('purchasesCompleted');
    const currentPurchases =
      typeof currentPurchasesRaw === 'number' && Number.isInteger(currentPurchasesRaw)
        ? currentPurchasesRaw
        : 0;

    const nextMissions =
      entryType === 'mission_reward' && input.amount > 0 ? currentMissions + 1 : currentMissions;

    const nowTs = Timestamp.now();

    tx.update(teamRef, {
      balance: nextBalance,
      missionsCompleted: nextMissions,
      updatedAt: nowTs,
    });

    tx.set(ledgerRef, {
      id: ledgerRef.id,
      teamId: input.teamId,
      type: entryType,
      amount: input.amount,
      reason: input.reason,
      orderId: null,
      createdBy: admin.uid,
      createdAt: nowTs,
    });

    const teamName = String(teamSnap.get('name') ?? '');
    const arkLevel = computeArkLevel(nextMissions, currentPurchases, settings.arkProgressRule);
    const existingEntries = Array.isArray(leaderboardSnap.get('entries'))
      ? (leaderboardSnap.get('entries') as LeaderboardRow[])
      : [];

    tx.set(leaderboardRef, {
      entries: upsertLeaderboardRow(existingEntries, {
        teamId: input.teamId,
        teamName,
        arkLevel,
        missionsCompleted: nextMissions,
      }),
      updatedAt: nowTs,
    });

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'adjustCredit',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'team',
        targetId: input.teamId,
        details: {
          amount: input.amount,
          type: entryType,
          reason: input.reason,
          previousBalance: currentBalance,
          newBalance: nextBalance,
        },
        createdAt: nowTs,
      }),
    );

    return {
      teamId: input.teamId,
      newBalance: nextBalance,
      missionsCompleted: nextMissions,
      ledgerId: ledgerRef.id,
    };
  });

  return result;
}

export async function handleUpsertProduct(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(UpsertProductSchema, rawData);

  const isNew = !input.productId;
  const productRef = input.productId
    ? deps.db.collection(COLLECTIONS.PRODUCTS).doc(input.productId)
    : deps.db.collection(COLLECTIONS.PRODUCTS).doc();
  const productId = productRef.id;
  const inventoryRef = deps.db.collection(COLLECTIONS.INVENTORY).doc(productId);
  const settingsRef = deps.db.collection(COLLECTIONS.SETTINGS).doc(SETTINGS_DOC_ID);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  const result = await deps.db.runTransaction(async (tx) => {
    const [productSnap, inventorySnap, settingsSnap] = await Promise.all([
      tx.get(productRef),
      tx.get(inventoryRef),
      tx.get(settingsRef),
    ]);

    const nowTs = Timestamp.now();
    const defaults = getDefaultSettings();
    const existingSettings = settingsSnap.exists ? settingsSnap.data() : undefined;
    const prevVersion =
      typeof existingSettings?.catalogVersion === 'number' &&
      Number.isInteger(existingSettings.catalogVersion)
        ? existingSettings.catalogVersion
        : defaults.catalogVersion;
    const nextCatalogVersion = prevVersion + 1;

    const existingCreatedAt = productSnap.exists
      ? (productSnap.get('createdAt') as Timestamp | undefined)
      : undefined;

    tx.set(productRef, {
      id: productId,
      name: input.name,
      description: input.description,
      category: input.category,
      price: input.price,
      maxPerOrder: input.maxPerOrder,
      active: input.active,
      sortOrder: input.sortOrder,
      imageKey: input.imageKey,
      imageUrl: input.imageUrl ?? null,
      createdAt: existingCreatedAt ?? nowTs,
      updatedAt: nowTs,
    });

    if (input.stock !== undefined || !inventorySnap.exists) {
      const stockValue = input.stock ?? 0;
      const existingInitial = inventorySnap.exists ? inventorySnap.get('initialStock') : undefined;
      tx.set(inventoryRef, {
        productId,
        stock: stockValue,
        initialStock:
          typeof existingInitial === 'number' && Number.isInteger(existingInitial)
            ? existingInitial
            : stockValue,
        updatedAt: nowTs,
      });
    }

    tx.set(
      settingsRef,
      {
        storeOpen:
          typeof existingSettings?.storeOpen === 'boolean'
            ? existingSettings.storeOpen
            : defaults.storeOpen,
        eventName:
          typeof existingSettings?.eventName === 'string'
            ? existingSettings.eventName
            : defaults.eventName,
        handoutPointText:
          typeof existingSettings?.handoutPointText === 'string'
            ? existingSettings.handoutPointText
            : defaults.handoutPointText,
        leaderboardEnabled:
          typeof existingSettings?.leaderboardEnabled === 'boolean'
            ? existingSettings.leaderboardEnabled
            : defaults.leaderboardEnabled,
        arkProgressRule: existingSettings?.arkProgressRule ?? defaults.arkProgressRule,
        catalogVersion: nextCatalogVersion,
        updatedAt: nowTs,
      },
      { merge: true },
    );

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: isNew ? 'createProduct' : 'updateProduct',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'product',
        targetId: productId,
        details: {
          name: input.name,
          category: input.category,
          price: input.price,
          maxPerOrder: input.maxPerOrder,
          active: input.active,
          stock: input.stock,
          catalogVersion: nextCatalogVersion,
        },
        createdAt: nowTs,
      }),
    );

    return {
      productId,
      catalogVersion: nextCatalogVersion,
    };
  });

  invalidateSettingsCache();
  return result;
}

export async function handleBulkImportProducts(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(BulkImportProductsSchema, rawData);

  const settingsRef = deps.db.collection(COLLECTIONS.SETTINGS).doc(SETTINGS_DOC_ID);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  const result = await deps.db.runTransaction(async (tx) => {
    const settingsSnap = await tx.get(settingsRef);
    const nowTs = Timestamp.now();
    const defaults = getDefaultSettings();
    const existingSettings = settingsSnap.exists ? settingsSnap.data() : undefined;
    const prevVersion =
      typeof existingSettings?.catalogVersion === 'number' &&
      Number.isInteger(existingSettings.catalogVersion)
        ? existingSettings.catalogVersion
        : defaults.catalogVersion;
    const nextCatalogVersion = prevVersion + 1;

    const createdIds: string[] = [];

    for (const item of input.products) {
      const productRef = deps.db.collection(COLLECTIONS.PRODUCTS).doc();
      const productId = productRef.id;
      const inventoryRef = deps.db.collection(COLLECTIONS.INVENTORY).doc(productId);
      const stockValue = item.stock ?? 0;

      tx.set(productRef, {
        id: productId,
        name: item.name,
        description: item.description,
        category: item.category,
        price: item.price,
        maxPerOrder: item.maxPerOrder,
        active: item.active,
        sortOrder: item.sortOrder,
        imageKey: item.imageKey,
        imageUrl: item.imageUrl ?? null,
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      tx.set(inventoryRef, {
        productId,
        stock: stockValue,
        initialStock: stockValue,
        updatedAt: nowTs,
      });

      createdIds.push(productId);
    }

    tx.set(
      settingsRef,
      {
        storeOpen:
          typeof existingSettings?.storeOpen === 'boolean'
            ? existingSettings.storeOpen
            : defaults.storeOpen,
        eventName:
          typeof existingSettings?.eventName === 'string'
            ? existingSettings.eventName
            : defaults.eventName,
        handoutPointText:
          typeof existingSettings?.handoutPointText === 'string'
            ? existingSettings.handoutPointText
            : defaults.handoutPointText,
        leaderboardEnabled:
          typeof existingSettings?.leaderboardEnabled === 'boolean'
            ? existingSettings.leaderboardEnabled
            : defaults.leaderboardEnabled,
        arkProgressRule: existingSettings?.arkProgressRule ?? defaults.arkProgressRule,
        catalogVersion: nextCatalogVersion,
        updatedAt: nowTs,
      },
      { merge: true },
    );

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'bulkImportProducts',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'product',
        targetId: 'bulk',
        details: {
          importedCount: createdIds.length,
          catalogVersion: nextCatalogVersion,
        },
        createdAt: nowTs,
      }),
    );

    return {
      importedCount: createdIds.length,
      productIds: createdIds,
      catalogVersion: nextCatalogVersion,
    };
  });

  invalidateSettingsCache();
  return result;
}

export async function handleSetProductActive(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(SetProductActiveSchema, rawData);

  const productRef = deps.db.collection(COLLECTIONS.PRODUCTS).doc(input.productId);
  const settingsRef = deps.db.collection(COLLECTIONS.SETTINGS).doc(SETTINGS_DOC_ID);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  const result = await deps.db.runTransaction(async (tx) => {
    const [productSnap, settingsSnap] = await Promise.all([
      tx.get(productRef),
      tx.get(settingsRef),
    ]);

    if (!productSnap.exists) {
      throw new HttpsError('not-found', 'المنتج غير موجود.');
    }

    const nowTs = Timestamp.now();
    const defaults = getDefaultSettings();
    const existingSettings = settingsSnap.exists ? settingsSnap.data() : undefined;
    const prevVersion =
      typeof existingSettings?.catalogVersion === 'number' &&
      Number.isInteger(existingSettings.catalogVersion)
        ? existingSettings.catalogVersion
        : defaults.catalogVersion;
    const nextCatalogVersion = prevVersion + 1;

    tx.update(productRef, {
      active: input.active,
      updatedAt: nowTs,
    });

    tx.set(
      settingsRef,
      {
        storeOpen:
          typeof existingSettings?.storeOpen === 'boolean'
            ? existingSettings.storeOpen
            : defaults.storeOpen,
        eventName:
          typeof existingSettings?.eventName === 'string'
            ? existingSettings.eventName
            : defaults.eventName,
        handoutPointText:
          typeof existingSettings?.handoutPointText === 'string'
            ? existingSettings.handoutPointText
            : defaults.handoutPointText,
        leaderboardEnabled:
          typeof existingSettings?.leaderboardEnabled === 'boolean'
            ? existingSettings.leaderboardEnabled
            : defaults.leaderboardEnabled,
        arkProgressRule: existingSettings?.arkProgressRule ?? defaults.arkProgressRule,
        catalogVersion: nextCatalogVersion,
        updatedAt: nowTs,
      },
      { merge: true },
    );

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'setProductActive',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'product',
        targetId: input.productId,
        details: {
          name: productSnap.get('name'),
          active: input.active,
          catalogVersion: nextCatalogVersion,
        },
        createdAt: nowTs,
      }),
    );

    return {
      productId: input.productId,
      active: input.active,
      catalogVersion: nextCatalogVersion,
    };
  });

  invalidateSettingsCache();
  return result;
}

export async function handleUpdateOrderStatus(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(UpdateOrderStatusSchema, rawData);

  const orderRef = deps.db.collection(COLLECTIONS.ORDERS).doc(input.orderId);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  return deps.db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError('not-found', 'الطلب غير موجود.');
    }

    const currentStatus = String(orderSnap.get('status') ?? '');
    if (currentStatus === 'cancelled') {
      throw new HttpsError('failed-precondition', 'لا يمكن تعديل طلب ملغى.');
    }
    if (currentStatus === 'delivered' && input.status !== 'delivered') {
      throw new HttpsError('failed-precondition', 'لا يمكن إرجاع حالة طلب تم تسليمه بالفعل.');
    }
    if (currentStatus === input.status) {
      return {
        orderId: input.orderId,
        status: currentStatus,
        changed: false,
      };
    }

    const nowTs = Timestamp.now();
    tx.update(orderRef, {
      status: input.status,
      updatedAt: nowTs,
    });

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'updateOrderStatus',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'order',
        targetId: input.orderId,
        details: {
          orderNumber: orderSnap.get('orderNumber'),
          previousStatus: currentStatus,
          newStatus: input.status,
        },
        createdAt: nowTs,
      }),
    );

    return {
      orderId: input.orderId,
      status: input.status,
      changed: true,
    };
  });
}

export async function handleCancelOrder(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(CancelOrderSchema, rawData);

  const orderRef = deps.db.collection(COLLECTIONS.ORDERS).doc(input.orderId);
  const ledgerRef = deps.db.collection(COLLECTIONS.LEDGER).doc();
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  return deps.db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError('not-found', 'الطلب غير موجود.');
    }

    const currentStatus = String(orderSnap.get('status') ?? '');
    if (currentStatus === 'cancelled') {
      return {
        orderId: input.orderId,
        status: 'cancelled',
        alreadyCancelled: true,
        refundedAmount: 0,
      };
    }
    if (currentStatus === 'delivered') {
      throw new HttpsError('failed-precondition', 'لا يمكن إلغاء طلب تم تسليمه بالفعل.');
    }

    const teamId = String(orderSnap.get('teamId') ?? '');
    const orderNumber = String(orderSnap.get('orderNumber') ?? '');
    const orderTotal = orderSnap.get('total');
    if (typeof orderTotal !== 'number' || !Number.isInteger(orderTotal) || orderTotal < 0) {
      throw new HttpsError('failed-precondition', 'قيمة الطلب غير صالحة للاسترداد.');
    }

    const items = Array.isArray(orderSnap.get('items'))
      ? (orderSnap.get('items') as Array<{ productId?: string; qty?: number }>)
      : [];

    const teamRef = deps.db.collection(COLLECTIONS.TEAMS).doc(teamId);
    const inventoryRefs = items
      .filter((item) => typeof item.productId === 'string' && typeof item.qty === 'number')
      .map((item) => ({
        ref: deps.db.collection(COLLECTIONS.INVENTORY).doc(item.productId as string),
        qty: item.qty as number,
      }));

    const [teamSnap, ...inventorySnaps] = await Promise.all([
      tx.get(teamRef),
      ...inventoryRefs.map((entry) => tx.get(entry.ref)),
    ]);

    if (!teamSnap.exists) {
      throw new HttpsError('not-found', 'الفريق المرتبط بالطلب غير موجود.');
    }

    const currentBalanceRaw = teamSnap.get('balance');
    const currentBalance =
      typeof currentBalanceRaw === 'number' && Number.isInteger(currentBalanceRaw)
        ? currentBalanceRaw
        : 0;
    const nextBalance = currentBalance + orderTotal;
    const nowTs = Timestamp.now();

    // Restock every ordered product
    for (let i = 0; i < inventoryRefs.length; i += 1) {
      const invSnap = inventorySnaps[i];
      const qtyToRestore = inventoryRefs[i].qty;
      if (invSnap.exists && Number.isInteger(qtyToRestore) && qtyToRestore > 0) {
        const currentStockRaw = invSnap.get('stock');
        const currentStock =
          typeof currentStockRaw === 'number' && Number.isInteger(currentStockRaw)
            ? currentStockRaw
            : 0;
        tx.update(invSnap.ref, {
          stock: currentStock + qtyToRestore,
          updatedAt: nowTs,
        });
      }
    }

    const currentPurchasesRaw = teamSnap.get('purchasesCompleted');
    const currentPurchases =
      typeof currentPurchasesRaw === 'number' && Number.isInteger(currentPurchasesRaw)
        ? currentPurchasesRaw
        : 0;

    tx.update(teamRef, {
      balance: nextBalance,
      purchasesCompleted: Math.max(0, currentPurchases - 1),
      updatedAt: nowTs,
    });

    tx.set(ledgerRef, {
      id: ledgerRef.id,
      teamId,
      type: 'refund',
      amount: orderTotal,
      reason: input.reason ?? `استرداد قيمة طلب ملغى ${orderNumber}`,
      orderId: input.orderId,
      createdBy: admin.uid,
      createdAt: nowTs,
    });

    tx.update(orderRef, {
      status: 'cancelled',
      updatedAt: nowTs,
    });

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'cancelOrder',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'order',
        targetId: input.orderId,
        details: {
          orderNumber,
          teamId,
          previousStatus: currentStatus,
          refundedAmount: orderTotal,
          reason: input.reason ?? 'إلغاء من المشرف',
        },
        createdAt: nowTs,
      }),
    );

    return {
      orderId: input.orderId,
      status: 'cancelled',
      alreadyCancelled: false,
      refundedAmount: orderTotal,
    };
  });
}

export async function handleSetStoreOpen(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore },
) {
  const admin = requireAdmin(auth);
  const input = parseInput(SetStoreOpenSchema, rawData);

  const settingsRef = deps.db.collection(COLLECTIONS.SETTINGS).doc(SETTINGS_DOC_ID);
  const leaderboardRef = deps.db.collection(COLLECTIONS.LEADERBOARD).doc(LEADERBOARD_DOC_ID);
  const auditRef = deps.db.collection(COLLECTIONS.AUDIT_LOG).doc();

  const result = await deps.db.runTransaction(async (tx) => {
    const settingsSnap = await tx.get(settingsRef);
    const teamsSnap = input.arkProgressRule
      ? await tx.get(deps.db.collection(COLLECTIONS.TEAMS).limit(200))
      : null;

    const defaults = getDefaultSettings();
    const existing = settingsSnap.exists ? settingsSnap.data() : undefined;
    const nowTs = Timestamp.now();

    const nextSettings = {
      storeOpen: input.storeOpen,
      eventName:
        input.eventName ??
        (typeof existing?.eventName === 'string' ? existing.eventName : defaults.eventName),
      handoutPointText:
        input.handoutPointText ??
        (typeof existing?.handoutPointText === 'string'
          ? existing.handoutPointText
          : defaults.handoutPointText),
      catalogVersion:
        typeof existing?.catalogVersion === 'number' && Number.isInteger(existing.catalogVersion)
          ? existing.catalogVersion
          : defaults.catalogVersion,
      leaderboardEnabled:
        input.leaderboardEnabled ??
        (typeof existing?.leaderboardEnabled === 'boolean'
          ? existing.leaderboardEnabled
          : defaults.leaderboardEnabled),
      arkProgressRule:
        input.arkProgressRule ?? existing?.arkProgressRule ?? defaults.arkProgressRule,
      updatedAt: nowTs,
    };

    tx.set(settingsRef, nextSettings, { merge: true });

    if (teamsSnap) {
      let rows: LeaderboardRow[] = [];
      for (const teamDoc of teamsSnap.docs) {
        const missionsRaw = teamDoc.get('missionsCompleted');
        const purchasesRaw = teamDoc.get('purchasesCompleted');
        const missions =
          typeof missionsRaw === 'number' && Number.isInteger(missionsRaw) ? missionsRaw : 0;
        const purchases =
          typeof purchasesRaw === 'number' && Number.isInteger(purchasesRaw) ? purchasesRaw : 0;
        rows = upsertLeaderboardRow(rows, {
          teamId: teamDoc.id,
          teamName: String(teamDoc.get('name') ?? ''),
          arkLevel: computeArkLevel(missions, purchases, nextSettings.arkProgressRule),
          missionsCompleted: missions,
        });
      }
      tx.set(leaderboardRef, {
        entries: rows,
        updatedAt: nowTs,
      });
    }

    tx.set(
      auditRef,
      buildAuditLogEntry({
        id: auditRef.id,
        action: 'setStoreOpen',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetType: 'settings',
        targetId: SETTINGS_DOC_ID,
        details: {
          storeOpen: nextSettings.storeOpen,
          leaderboardEnabled: nextSettings.leaderboardEnabled,
          eventName: nextSettings.eventName,
          arkProgressRule: nextSettings.arkProgressRule,
        },
        createdAt: nowTs,
      }),
    );

    return nextSettings;
  });

  invalidateSettingsCache();
  return result;
}
