# Security Specification & Threat Test Matrix (`firestore.rules`)

## 1. Core Data Invariants
1. **Zero Client Writes**: No authenticated user—neither anonymous, team (`role='team'`), nor admin (`role='admin'`)—can write directly to any Firestore document. All writes execute via Cloud Functions.
2. **No Anonymous Access**: Unauthenticated requests cannot read or list any collection.
3. **Secret Hash Isolation**: `codeHash` and `failedAttempts` live in `teams/{teamId}/private/security` (admin-only reads) and `teams/{teamId}` rules additionally deny any read if `codeHash` is ever present in `resource.data`.
4. **Tenant Isolation**: A team signed in with `{ role: 'team', teamId: 'team-alpha' }` can read only its own `teams/team-alpha`, its own `orders`, and its own `ledger` entries. Cross-team `get` or `list` queries are denied.
5. **Catalog Active-Only Filtering**: Teams can read/list `products` only where `active == true`; hidden/draft products remain admin-only.
6. **Admin Isolation**: `auditLog`, `orderNumbers`, `rateLimits`, and `teams/*/private/*` are strictly restricted to callers with custom claim `role == 'admin'`.

## 2. Adversarial Test Matrix ("Dirty Dozen")
1. Anonymous `get` on `products`, `inventory`, `settings/global` -> **DENIED**
2. Anonymous `list` on `products`, `orders`, `teams` -> **DENIED**
3. Team A `get` on Team B's `teams/team-beta` (balance theft attempt) -> **DENIED**
4. Team A `list` on `teams` collection (team enumeration) -> **DENIED**
5. Team A `get` on `teams/team-alpha/private/security` (`codeHash` read attempt) -> **DENIED**
6. Team A `get` on malformed `teams/team-alpha` containing `codeHash` -> **DENIED**
7. Team A `get` or `list` on Team B's `orders` or `ledger` -> **DENIED**
8. Team A `list` on `orders` or `ledger` without scoping `where('teamId', '==', 'team-alpha')` -> **DENIED**
9. Team A `get` or `list` on inactive `products` (`active: false`) -> **DENIED**
10. Team A `update` on own `teams/team-alpha` (`{ balance: 999999 }`) -> **DENIED**
11. Team A `create` on `orders`, `ledger`, `products`, or `inventory` -> **DENIED**
12. Team A `get` or `list` on `auditLog`, `orderNumbers`, or `rateLimits` -> **DENIED**
13. Admin (`role: 'admin'`) `write` directly via client SDK -> **DENIED** (must go through Cloud Functions)
