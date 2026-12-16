# Al-Rally Data Model (PostgreSQL)

The source of truth is `sql/schema.sql` (idempotent DDL, applied by `ensureSchemaAndSeed`).
All credit values (`price`, `total`, `balance`, `amount`) and stock counts are **integers**, never floats.
Browsers never talk to the database: every read and write goes through the Express API in `server.ts`.

| Table | Purpose | Key columns |
| --- | --- | --- |
| `settings` | Single row (`id = 'global'`) with store switches | `store_open`, `event_name`, `handout_point_text`, `catalog_version`, `leaderboard_enabled`, `ark_progress_rule` |
| `admins` | Organizer accounts | `email` (unique), `password_hash` (scrypt) |
| `teams` | One row per team | `name`, `active`, `balance` (>= 0), `missions_completed`, `purchases_completed`, `last_order_at` |
| `team_security` | Team login secret, kept apart from `teams` | `code_hash` (HMAC-SHA256 with pepper, unique), lockout fields |
| `products` | Static catalog data | `name`, `category`, `price` (> 0), `max_per_order`, `active`, `sort_order`, `image_key`, `image_url` |
| `inventory` | Stock per product, separate so purchases never touch catalog rows | `stock` (>= 0), `initial_stock` |
| `orders` | Placed orders | `team_id`, `idempotency_key`, `items` (JSON snapshot), `total`, `status`, `order_number` (unique) |
| `ledger` | Append-only credit history | `team_id`, `type`, `amount`, `reason`, `order_id`, `created_by` |
| `audit_log` | Admin and system actions | `action`, `actor_uid`, `target_type`, `target_id`, `details` |
| `rate_limits` | Persistent login lockouts | `scope` (`ip` / `device`), `key_hash`, `lockout_until` |

## Rules enforced in the database

- `teams.balance`, `inventory.stock` and `orders.total` have `CHECK (>= 0)` constraints.
- `orders` has `UNIQUE (team_id, idempotency_key)` and the order id is `<teamId>_<idempotencyKey>`, so a retried checkout cannot create a second order.
- `orders.status` is one of `new`, `preparing`, `delivered`, `cancelled`.
- `ledger.type` is one of `initial`, `purchase`, `mission_reward`, `refund`, `manual_adjustment`.
- The team balance must always equal the sum of that team's ledger rows (checked by `npm run reconcile:neon`).

## Order placement (`server/handlers/orders.ts`)

One transaction: lock the team row, check the idempotency key, read prices and stock from the database
(never from the client), verify balance and stock, then update stock, balance, ledger and orders together.
A failure at any step rolls everything back.
