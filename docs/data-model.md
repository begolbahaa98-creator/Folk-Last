# Al-Rally (الرالي) — Firestore Data Model

All monetary/credit values (`price`, `unitPrice`, `lineTotal`, `total`, `balance`, `amount`) and stock counts (`stock`, `qty`, `maxPerOrder`, `sortOrder`, `catalogVersion`) are **strictly integers** (never floating point).

Clients have **zero direct write access** to Firestore. Every mutation executes inside Firebase Cloud Functions using the Firebase Admin SDK.

---

## 1. Collections & Subcollections

### `teams/{teamId}`
Public-to-team operational state (safe for the owning team to listen to for live balance updates).
- `id`: `string` — Document ID (e.g. `team-falcon`).
- `name`: `string` — Team display name in Arabic.
- `active`: `boolean` — Inactive teams cannot log in or place orders.
- `balance`: `number` (integer) — Denormalized current credit balance, derived strictly from `ledger` inside transactions.
- `missionsCompleted`: `number` (integer) — Server-maintained count of `mission_reward` entries for Stage 7 ark progress.
- `purchasesCompleted`: `number` (integer, optional, default `0`) — Server-maintained count of non-cancelled orders for optional Stage 7 purchase-based ark progress.
- `lastOrderAt`: `Timestamp | null` — Timestamp of last successful order (used inside checkout transaction to enforce cooldown between orders from the same team).
- `createdAt`: `Timestamp`
- `updatedAt`: `Timestamp`

### `teams/{teamId}/private/security`
Isolated authentication & brute-force lockout record. **Never readable by any team client** (admin/server only), guaranteeing `codeHash` and lockout metadata are never exposed to team browsers.
- `codeHash`: `string` — Cryptographic hash (HMAC-SHA256 / scrypt) of the team's secret login code. Plaintext code is never stored.
- `failedAttempts`: `number` (integer) — Consecutive failed login attempts since last reset.
- `lastFailedAt`: `Timestamp | null`
- `lockoutUntil`: `Timestamp | null` — Present when temporary lockout is active.
- `updatedAt`: `Timestamp`

### `products/{productId}`
Static catalog item metadata. **Never modified by purchases** so `catalogVersion` stays stable and clients cache the catalog for the entire session.
- `id`: `string`
- `name`: `string` — Arabic product title.
- `description`: `string` — Arabic product description.
- `category`: `'ropes' | 'poles' | 'tools' | 'hardware' | 'other'`
- `price`: `number` (integer >= 0) — Price in integer credits.
- `maxPerOrder`: `number` (integer >= 1) — Maximum units allowed per single order.
- `active`: `boolean` — Only active products are visible to signed-in teams.
- `sortOrder`: `number` (integer) — Display sort index.
- `imageKey`: `string` — Key mapping to custom SVG product illustration.
- `imageUrl`: `string | null` — Optional custom image URL.
- `createdAt`: `Timestamp`
- `updatedAt`: `Timestamp`

### `inventory/{productId}`
Stock level separated from `products` so purchases never invalidate the cached catalog. Written only by Cloud Functions.
- `productId`: `string` — Matches `products/{productId}`.
- `stock`: `number` (integer >= 0) — Remaining available units.
- `initialStock`: `number` (integer >= 0) — Baseline stock used by Stage 9 reconciliation (`initialStock == stock + netOrderedQty`).
- `updatedAt`: `Timestamp`

### `orders/{orderId}`
Order record created atomically inside `placeOrder` transaction.
- `id`: `string` — Deterministically derived as `${teamId}_${idempotencyKey}` so duplicate submissions collide on the exact same document.
- `teamId`: `string`
- `teamName`: `string` — Snapshot at order time.
- `idempotencyKey`: `string` — Client-generated UUID.
- `items`: `Array<OrderItemSnapshot>` (bounded list, max 50 lines):
  - `productId`: `string`
  - `name`: `string` — Product name snapshot at order time.
  - `unitPrice`: `number` (integer >= 0) — Server-side price snapshot at order time.
  - `qty`: `number` (integer >= 1, <= `maxPerOrder`)
  - `lineTotal`: `number` (integer >= 0) — `unitPrice * qty`.
- `total`: `number` (integer >= 0) — Sum of `lineTotal`.
- `status`: `'new' | 'preparing' | 'delivered' | 'cancelled'`
- `orderNumber`: `string` — Short human-friendly code (e.g. `ARK-4821`) guaranteed unique via `orderNumbers/{orderNumber}`.
- `createdAt`: `Timestamp`
- `updatedAt`: `Timestamp`

### `orderNumbers/{orderNumber}`
Tiny create-only uniqueness reservation document (avoids a single shared global counter bottleneck).
- `orderId`: `string`
- `teamId`: `string`
- `createdAt`: `Timestamp`

### `ledger/{entryId}`
Append-only integer credit ledger. Team `balance` must always equal the sum of all `ledger` entries for that `teamId`.
- `id`: `string`
- `teamId`: `string`
- `type`: `'initial' | 'purchase' | 'mission_reward' | 'refund' | 'manual_adjustment'`
- `amount`: `number` (integer, positive or negative; never `0`)
- `reason`: `string` — Mandatory Arabic explanation.
- `orderId`: `string | null` — Linked order ID for `purchase` / `refund` entries.
- `createdBy`: `string` — Admin UID or `'system:checkout'`.
- `createdAt`: `Timestamp`

### `settings/global`
Small configuration document listened to by clients to detect catalog updates and store status.
- `storeOpen`: `boolean`
- `eventName`: `string`
- `handoutPointText`: `string`
- `catalogVersion`: `number` (integer >= 1) — Incremented only when an admin creates/edits/toggles products.
- `leaderboardEnabled`: `boolean`
- `arkProgressRule`:
  - `missionsPerLayer`: `number` (integer >= 1)
  - `includePurchases`: `boolean`
- `updatedAt`: `Timestamp`

### `leaderboard/summary`
Single summary document updated by Cloud Functions so ranking views never scan all `teams`.
- `entries`: `Array<LeaderboardEntry>` (bounded by team count):
  - `teamId`: `string`
  - `teamName`: `string`
  - `arkLevel`: `number` (integer >= 0)
  - `missionsCompleted`: `number` (integer >= 0)
- `updatedAt`: `Timestamp`

### `auditLog/{logId}`
Immutable admin audit trail written by Cloud Functions on every admin action.
- `id`: `string`
- `action`: `string` (e.g. `'createTeam'`, `'adjustCredit'`, `'upsertProduct'`, `'cancelOrder'`)
- `actorUid`: `string`
- `actorEmail`: `string`
- `targetType`: `string`
- `targetId`: `string`
- `details`: `Record<string, unknown>`
- `createdAt`: `Timestamp`

### `rateLimits/{limitId}`
Server-only login lockout records written only when an in-memory rate-limit threshold triggers a lockout.
- `scope`: `'ip' | 'device'`
- `keyHash`: `string`
- `failedAttempts`: `number` (integer)
- `lockoutUntil`: `Timestamp`
- `updatedAt`: `Timestamp`

---

## 2. Read & Write Access Matrix

| Path | Anonymous | Team (`role='team'`) | Admin (`role='admin'`) | Client Writes |
| :--- | :--- | :--- | :--- | :--- |
| `teams/{teamId}` | Denied | `get` own `teamId` only (never contains `codeHash`) | `get`, `list` | Denied |
| `teams/{teamId}/private/{docId}` | Denied | Denied | `get`, `list` | Denied |
| `products/{productId}` | Denied | `get`, `list` where `active == true` | `get`, `list` | Denied |
| `inventory/{productId}` | Denied | `get`, `list` | `get`, `list` | Denied |
| `orders/{orderId}` | Denied | `get`, `list` where `teamId == auth.teamId` | `get`, `list` | Denied |
| `ledger/{entryId}` | Denied | `get`, `list` where `teamId == auth.teamId` | `get`, `list` | Denied |
| `settings/global` | Denied | `get` (`settings/global` only) | `get`, `list` | Denied |
| `leaderboard/summary` | Denied | `get` when `leaderboardEnabled == true` | `get`, `list` | Denied |
| `orderNumbers/{orderNumber}` | Denied | Denied | `get`, `list` | Denied |
| `auditLog/{logId}` | Denied | Denied | `get`, `list` | Denied |
| `rateLimits/{limitId}` | Denied | Denied | `get`, `list` | Denied |

---

## 3. Security & Quota Invariants

1. **Integer Credits & Quantities**: Every credit amount, price, balance, and quantity is stored and validated as a finite integer (`Number.isInteger`).
2. **Idempotent Checkout**: Order document IDs are derived from `${teamId}_${idempotencyKey}` so concurrent/retried submissions hit the exact same transaction document.
3. **Single-Transaction Atomicity**: Balance check, stock check, stock decrement, balance decrement, ledger append, and order + `orderNumbers` creation happen in one Firestore transaction.
4. **Catalog vs. Inventory Separation**: Purchases mutate `inventory/{productId}` only, never `products/{productId}` or `settings/global.catalogVersion`.
5. **Secret Isolation**: `codeHash` and `failedAttempts` reside in `teams/{teamId}/private/security`, inaccessible to team clients, with an explicit `!('codeHash' in resource.data)` safeguard on `teams/{teamId}`.
