# Security Summary

**Reviewed Files**: 26
**Issues Resolved**: 7

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Rate-Limit IP Resolution | `server.ts` | 84 | `getClientIp` prioritized the leftmost IP in `X-Forwarded-For`, allowing clients to prepend spoofed IPs and rotate brute-force buckets. | Medium | Fixed | Prioritized Express proxy-resolved `req.ip` (when non-loopback under `trust proxy: 1`) and fell back to the rightmost proxy hop rather than index `0`. |
| Immediate Team Revocation | `server.ts`, `server/lib/teamStatusCache.ts`, `server/lib/realtime.ts` | 401 | Disabled teams retained valid stateless HMAC session tokens on storefront read routes until `/api/team/me` or order placement. | High | Fixed | Added `requireActiveSessionActor` (`assertTeamActorActive` with 15s TTL cache, invalidated on `handleSetTeamActive`/`handleRegenerateTeamCode`) across `/api/events`, `/api/store/*`, `/api/orders*`, `/api/ledger`, and `/api/leaderboard`, and disconnected active SSE clients on team disable. |
| Origin & CORS Enforcement | `server.ts`, `.env.example` | 121 | Express `/api/*` had no explicit cross-origin allowlist enforcement or `ALLOWED_ORIGINS` verification. | Medium | Fixed | Added `evaluateApiOrigin(req)` denying untrusted cross-origin `Origin` headers with `403 permission-denied` and echoing only explicitly allowed `ALLOWED_ORIGINS` (never `*`). |
| Idle Polling & SSE Failure Loops | `src/lib/api.ts`, `src/features/auth/TeamSessionContext.tsx`, `src/pages/OrdersPage.tsx`, `src/pages/AdminShellPage.tsx` | 169 | Multiple views opened independent `EventSource` streams and ran 10s–15s `setInterval` polls when idle, while broken connections retried indefinitely. | Medium | Fixed | Replaced polling timers with a single reference-counted SSE manager (`subscribeServerEvents`) that closes `EventSource` on unmount and halts reconnect loops after `MAX_SSE_RECONNECT_ATTEMPTS = 4` exponential backoff attempts. |
| Stock Reconciliation Drift | `server/handlers/admin.ts` | 405 | Editing product stock overwritten `stock` without adjusting `initial_stock`, causing `ordered + stock === initial_stock` checks to diverge after restocks. | Low | Fixed | Updated `handleUpsertProduct` inventory upsert to preserve `initial_stock = GREATEST(EXCLUDED.stock, inventory.initial_stock + (EXCLUDED.stock - inventory.stock))`. |
| Image URL Scheme Validation | `server/lib/validators.ts` | 114 | `UpsertProductSchema.imageUrl` previously accepted non-HTTPS URI schemes such as `javascript:` or `data:`. | Medium | Fixed | Restricted server validation strictly to `https://` URLs. |
| Cached Image URI Defense | `src/lib/safeUrl.ts`, `src/components/illustrations/ProductIllustration.tsx`, `src/features/store/catalogCache.ts`, `src/features/store/StoreContext.tsx` | 1 | Image URLs read from API responses or `localStorage` cache could pass unsafe URI schemes to `<img src>`. | Medium | Fixed | Added `sanitizeImageUrl()` allowing only `https://`, local `/assets/`, or localhost dev URLs before rendering or caching. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Client-to-DB Isolation | `server.ts`, `server/db.ts`, `src/lib/api.ts` | Browsers have zero PostgreSQL drivers, SQL connection strings, or DB credentials; all database reads and writes execute exclusively through authenticated Express `/api/*` routes over parameterized SQL queries. |
| Server-Computed Atomic Checkout | `server/handlers/orders.ts` | Computes product prices, per-order caps, stock availability, and totals strictly on the server inside one PostgreSQL `BEGIN`/`COMMIT` transaction holding `FOR UPDATE` row locks on `teams` and sorted `inventory` rows, guarded by deterministic `${teamId}_${idempotencyKey}` IDs and per-team `last_order_at` cooldown. |
| Secret & Session Boundaries | `server/lib/codes.ts`, `server/lib/session.ts`, `.env.example` | Requires `TEAM_CODE_PEPPER` and `SESSION_SECRET` (with fail-fast guards in production), stores only HMAC-SHA256 hashes in `team_security.code_hash`, signs HMAC-SHA256 `HttpOnly` cookies (`SameSite=Lax`), and enforces CSRF `Origin`/`X-Requested-With` validation on cookie mutations. |
| Input Schemas & Payload Bounds | `server/lib/validators.ts` | Enforces Zod `.strict()` schemas on every auth, checkout, and admin endpoint to reject unknown fields (`price`, `teamId`), negative/fractional quantities, and oversized inputs. |
| Brute-Force Lockout & Timing Padding | `server/lib/rateLimit.ts`, `server/handlers/auth.ts` | Enforces constant Arabic error messages and >=250ms response padding on `/api/auth/team-login` and `/api/auth/admin-login`, tracking both IP and `deviceId` thresholds in memory before persisting lockouts in `rate_limits`. |
| Structured Logging & Error Monitoring | `server/lib/logger.ts`, `server.ts` | Emits JSON logs with `X-Request-Id` correlation, automatically redacts secrets/passwords/tokens/Postgres URLs, and exposes bounded recent error metrics on admin-only `GET /api/admin/monitoring`. |
| Browser Security Headers & CSP | `vercel.json`, `index.html`, `server.ts` | Serves `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy`, `Referrer-Policy`, `Cache-Control: no-store` on `/api/*`, and `script-src 'self'` without inline scripts or production source maps. |

## PoC Verification

### Spoofed X-Forwarded-For Rate-Limit Bypass Guard
#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-spoofable IP bucket selection in login rate limiter |
| Impact | Medium |
| Affected File | `server.ts:84` |
| Test Scenario | HTTP request carrying `X-Forwarded-For: 203.0.113.1..6, 198.51.100.77` with rotating spoofed leftmost IPs |

#### How It Was Fixed
`getClientIp` resolves Express `req.ip` first whenever non-loopback and, when falling back to `x-forwarded-for`, extracts the rightmost proxy hop appended by the platform load balancer rather than index `0`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Login request enters `POST /api/auth/team-login` at `server.ts:582` | Calls `getClientIp(req)` |
| 2 | `getClientIp` ignores client-prepended leftmost entries and resolves `"198.51.100.77"` (`server.ts:96`) | Stable IP bucket retained across attempts 1–6 |
| 3 | `recordLoginFailure` persists IP + device lockout on attempt 5 (`server/lib/rateLimit.ts:139`) | **Handled Safely** — HTTP `429` returned on attempts 5 & 6 (`tests/stage9-hardening.test.ts` & `scripts/stress-test-stage9.ts`) |

#### Conclusion
**Fix Verified** - Rotating spoofed `X-Forwarded-For` prefixes no longer resets brute-force lockout counters.

### Immediate Session Revocation & Cross-Origin Guard
#### Summary
| Field | Value |
|---|---|
| Issue Type | Continued storefront read access after team deactivation and missing explicit CORS allowlist check |
| Impact | High |
| Affected File | `server.ts:121`, `server.ts:401`, `server/lib/teamStatusCache.ts:46` |
| Test Scenario | Admin disables active team while team holds valid `sessionToken`; untrusted cross-origin request sends `Origin: https://evil-attacker.example` |

#### How It Was Fixed
`handleSetTeamActive` invalidates `teamStatusCache` and schedules immediate SSE stream termination (`disconnectTeamSseClients`), while `requireActiveSessionActor` checks `active = TRUE` on `/api/events`, `/api/store/*`, `/api/orders*`, `/api/ledger`, and `/api/leaderboard`. Separately, `evaluateApiOrigin` rejects untrusted cross-origin callers with `403`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `PATCH /api/admin/teams/:teamId/active` sets `active: false` (`server.ts:1463`) | Invalidates cache and closes SSE streams |
| 2 | Disabled team sends `POST /api/orders` and `GET /api/store/products` | `requireActiveSessionActor` throws `permission-denied` and clears session cookie (`server.ts:413`) |
| 3 | Cross-origin caller sends `Origin: https://evil-attacker.example` | `evaluateApiOrigin` rejects with `403` (`server.ts:336`) |

#### Conclusion
**Fix Verified** - Disabled teams are blocked across all API routes immediately (`403`), and untrusted cross-origin callers are rejected.

### Idle Polling Elimination & Bounded SSE Reconnect Backoff
#### Summary
| Field | Value |
|---|---|
| Issue Type | Background timer polling and unbounded failure-loop retries |
| Impact | Medium |
| Affected File | `src/lib/api.ts:175`, `src/features/auth/TeamSessionContext.tsx`, `src/pages/OrdersPage.tsx`, `src/pages/AdminShellPage.tsx` |
| Test Scenario | Idle authenticated views over 2 minutes and `EventSource` continuous `onerror` loop |

#### How It Was Fixed
Removed all `10s`/`15s` `setInterval` background polls across `TeamSessionContext`, `OrdersPage`, and `AdminShellPage`, consolidated real-time notifications into one reference-counted SSE connection (`subscribeServerEvents`), and capped reconnect retries at `MAX_SSE_RECONNECT_ATTEMPTS = 4` (`1.5s`, `3s`, `6s`, then stop).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | All subscribers invoke returned unsubscribe callback (`src/lib/api.ts:288`) | `closeActiveSseSource()` closes `EventSource`; 0 requests over next 2 minutes |
| 2 | Server stream fails repeatedly (`onerror` handler at `src/lib/api.ts:251`) | Exponential backoff fires up to attempt 4, then sets `stoppedByBackoff = true` and stops permanently |

#### Conclusion
**Fix Verified** - Unsubscribed listeners stop cleanly, idle screens generate zero HTTP requests, and failing clients halt instead of spinning in a retry loop.
