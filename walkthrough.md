# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 3

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Rate-Limit IP Resolution | `functions/src/index.ts` | 38 | `extractClientIp` prioritized the leftmost IP in `X-Forwarded-For`, allowing clients to prepend spoofed IPs and rotate buckets. | Medium | Fixed | Prioritized platform-resolved `rawReq.ip` and fell back to the rightmost proxy hop rather than index 0. |
| Image URL Scheme Validation | `functions/src/lib/validators.ts` | 95 | `UpsertProductSchema.imageUrl` used `z.string().url()`, which accepts non-HTTPS URI schemes such as `javascript:` or `data:`. | Medium | Fixed | Restricted server validation strictly to `https://` URLs. |
| Cached Image URI Defense | `src/lib/safeUrl.ts`, `src/components/illustrations/ProductIllustration.tsx`, `src/features/store/catalogCache.ts`, `src/features/store/StoreContext.tsx` | 1 | Image URLs read from Firestore or `localStorage` cache were passed directly to `<img src>` without client-side protocol sanitization. | Medium | Fixed | Added `sanitizeImageUrl()` allowing only `https://`, local `/assets/`, or localhost dev URLs before rendering or caching. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Fail-Closed Database Access | `firestore.rules` | Denies all client writes across every collection and limits team reads strictly to active catalog, inventory, global settings, and owning team records (with `codeHash` isolated in `/teams/{teamId}/private/security`). |
| Server-Computed Transactions | `functions/src/handlers/orders.ts` | Computes product prices, per-order caps, stock, and totals exclusively on the server inside one atomic Firestore transaction guarded by UUID `idempotencyKey` and per-team `lastOrderAt` cooldown. |
| Secret & Key Boundaries | `functions/src/lib/codes.ts`, `.env.example`, `.gitignore` | Requires server-side `TEAM_CODE_PEPPER` (>=16 chars) outside emulator mode and stores only HMAC-SHA256 team code hashes; browser config contains only public Firebase Web identifiers. |
| Input Schemas & Payload Bounds | `functions/src/lib/validators.ts` | Enforces Zod `.strict()` schemas on every callable function to reject unknown fields, negative/fractional quantities, and oversized inputs. |
| Rate Limiting & Lockout | `functions/src/lib/rateLimit.ts`, `functions/src/handlers/auth.ts` | Enforces constant-message, timing-padded login verification with in-memory throttling first and persistent `rateLimits` lockout writes only when lockout triggers. |
| Browser Security Headers & CSP | `vercel.json`, `index.html` | Serves HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy`, `Referrer-Policy`, and `script-src 'self'` without inline scripts; Vite disables production source maps (`sourcemap: false`). |
| Safe Checkout & Duplicate Prevention | `src/features/orders/checkoutIdempotency.ts`, `src/features/orders/placeOrderClient.ts`, `src/pages/CheckoutPage.tsx`, `src/pages/OrderConfirmationPage.tsx` | Persists one UUID `idempotencyKey` per cart state across memory and `sessionStorage`, blocks double-clicks synchronously, stops retries immediately on `resource-exhausted`, and navigates with `{ replace: true }` so confirmation refreshes never trigger re-orders. |
| Production Operational Controls (Planned) | `SECURITY_CHECKLIST.md`, `functions/src/index.ts` | `ALLOWED_ORIGINS`, Firebase App Check, and admin TOTP MFA remain tracked for Stage 8/Stage 10 production launch. |

## PoC Verification

### Spoofed X-Forwarded-For Rate-Limit Bypass Guard
#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-spoofable IP bucket selection in rate limiter |
| Impact | Medium |
| Affected File | `functions/src/index.ts:38` |
| Test Scenario | HTTP request carrying `X-Forwarded-For: 203.0.113.99, 198.51.100.14` with platform `rawReq.ip = "198.51.100.14"` |

#### How It Was Fixed
`extractClientIp` now resolves `rawReq.ip` first whenever it is non-loopback and, when reading `x-forwarded-for`, takes the rightmost hop appended by the load balancer rather than the client-controlled leftmost index.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Login callable enters `loginWithTeamCode` in `functions/src/index.ts:100` | Calls `extractClientIp(request)` |
| 2 | `extractClientIp` evaluates `rawReq.ip` at `functions/src/index.ts:48` (or rightmost hop at line 60) | Resolves `"198.51.100.14"` and ignores `"203.0.113.99"` |
| 3 | `handleLoginWithTeamCode` hashes that stable IP into `checkLoginRateLimit` | **Handled Safely** — repeated failures accumulate in the true caller IP bucket |

#### Conclusion
**Fix Verified** - Prepending arbitrary IPs to `X-Forwarded-For` no longer rotates rate-limit buckets.

### Non-HTTPS Product Image URI Rejection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe URI scheme acceptance in product image URLs |
| Impact | Medium |
| Affected File | `functions/src/lib/validators.ts:95` and `src/lib/safeUrl.ts:6` |
| Test Scenario | Product payload or cached item with `imageUrl: "javascript:alert(1)"` or `"data:text/html,<script>alert(1)</script>"` |

#### How It Was Fixed
Server-side `UpsertProductSchema` enforces `https://` URLs via Zod `.refine()`, and client-side `sanitizeImageUrl()` drops any non-HTTPS external URI before storage caching or `<img>` rendering.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Payload arrives at `UpsertProductSchema` in `functions/src/lib/validators.ts:95` or `readCachedCatalog` in `src/features/store/catalogCache.ts:64` | URL is validated against `https://` prefix / URL protocol check |
| 2 | `UpsertProductSchema` `.refine()` fails on `javascript:` and `sanitizeImageUrl()` returns `null` | Unsafe URL rejected on server and stripped on client (`tests/checkout-orders.test.ts` asserts both) |
| 3 | `ProductIllustration.tsx:460` falls back cleanly to inline SVG artwork | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither admin input nor tampered browser storage can pass non-HTTPS executable URIs into `<img src>`.
