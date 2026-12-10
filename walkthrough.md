# Security Summary

**Reviewed Files**: 26
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Deleted Account Re-Login & Resurrection | `src/components/auth/LoginPortalView.tsx`, `src/context/AppContext.tsx`, `src/services/firestoreService.ts` | 170 | After Super Admin removed a user, stale browser storage let that deleted user sign back in and silently re-created their removed cloud account on session restore. | High | Fixed | Added server-verified `getAppUserStatusByEmail` and `shouldBlockDeletedLocalAccount` in `src/utils/authSecurity.ts`; synced accounts confirmed missing on the server are blocked from sign-in and auto-restore (while keeping Super Admin and offline/quota fallbacks working). |
| Claimed Password Hash Overwrite in Cloud Rules | `firestore.rules` | 124 | Cloud database update rules allowed subsequent unauthenticated updates on `/app_users/{userId}` to modify `passwordHash` or `requiresPasswordSetup` even after an account was claimed. | High | Fixed & Deployed | Locked `passwordHash`, `requiresPasswordSetup`, and `passwordSetExplicitly` once `passwordSetExplicitly == true` in `firestore.rules` (deployed live) and prevented `syncAppUserRecord` from resending hashes for already-claimed accounts. |
| Directory Password Hash Caching | `src/services/firestoreService.ts`, `src/context/AppContext.tsx` | 1055 | User directory subscriptions fetched `passwordHash` fields into React state and persisted them into `localStorage` (`NFL_QMS_CACHED_APP_USERS_V1`). | Medium | Fixed | Added `includePasswordHash = false` projection on directory list reads and `stripSensitiveUserFields()` before storing directory caches in `localStorage`. |
| Admin Login Bypass | `src/components/auth/LoginPortalView.tsx` | — | Entering the admin email previously signed in directly without verifying any password, and a client-side OTP mode displayed the login code on screen with an Auto-Fill button. | High | Fixed | Removed the admin password bypass and client-side login OTP bypass; all sign-ins now require salted password hash verification (with a one-time password claim flow for unclaimed accounts). |
| Hardcoded & Plaintext Credentials | `src/components/auth/LoginPortalView.tsx` & `src/utils/authSecurity.ts` | 385 | Default passwords were embedded in client source code, user passwords were saved in plaintext in `localStorage`, and "Remember Credentials" stored reversible Base64 passwords. | High | Fixed | Removed all hardcoded default passwords, implemented salted PBKDF2 (`SHA-256`, 100,000 iterations) hashing in `src/utils/authSecurity.ts`, auto-migrated any legacy plaintext entries on load, and used opaque remember tokens (`rememberSession.ts`). |
| Self-Registration Privilege Escalation & Overwrite | `src/components/auth/LoginPortalView.tsx` | 501 | Visitors could potentially overwrite pre-seeded accounts or escalate to `Admin` without Super Admin delegation. | High | Fixed | Public self-registration rejects duplicates (including Super Admin) and routes `Admin` requests as pending `Viewer` accounts until approved by `quality.engineer.bd@gmail.com`. |
| Default Role & Unchecked Destructive Actions | `src/context/AppContext.tsx` | 367 | Unauthenticated fallback role defaulted to `Admin`, and `clearAllData` / `updateSettings` did not verify role permissions inside the context methods. | Medium | Fixed | Changed default fallback roles to `Viewer`, persisted active session role inside `sessionStorage`, and enforced `canManageSettings` inside `clearAllData` and `updateSettings`. |
| Unsanitized HTML in Print Export | `src/utils/exportUtils.ts` & `src/components/reports/ReportsView.tsx` | 177 | `printQualityReport` injected unescaped title and report table HTML into `window.open` / `document.write`, allowing malicious PDF/form fields to run scripts. | High | Fixed | Added `escapeHtml` and `sanitizeReportHtml` in `src/utils/exportSecurity.ts`, escaped every report cell in `ReportsView.tsx`, and switched printing to a hidden `iframe` using `srcdoc` with zero inline scripts. |
| Spreadsheet Formula Injection | `src/utils/exportUtils.ts` & `src/utils/exportSecurity.ts` | 49 | Raw text values starting with `=`, `+`, `-`, `@`, or tab/newline characters were written directly into `.xlsx` cells. | Medium | Fixed | Added `sanitizeSpreadsheetCell` to prefix formula-trigger characters with a single quote so spreadsheet apps treat exported cells strictly as text, and sanitized filenames via `sanitizeExportFilename`. |
| Boot Fallback DOM Injection & Console Warning Spam | `index.html`, `src/context/AppContext.tsx`, `src/components/common/PWAUpdateToast.tsx`, `src/lib/firebase.ts` | — | Boot fallback wrote raw error strings via `innerHTML`, and duplicate Firestore listener/SW update warnings triggered repeated preview warnings. | Low | Fixed | Rebuilt `showBootFallback` using safe DOM text methods (`textContent`) and consolidated cloud listener/offline fallbacks into a single UI notice without warning spam. |
| Outdated & Unused Dependencies | `package.json` | — | Direct package `xlsx@0.18.5` had known prototype pollution and regex DoS advisories, and unused template packages (`@google/genai`, `express`, `dotenv`) remained installed. (Note: `bun audit` still reports 20 advisories strictly inside transitive build-time/server-only subpackages such as `firebase`'s `@grpc/grpc-js`/`websocket-driver`, `vite-plugin-pwa`'s `workbox-build`, `pptxgenjs`'s `image-size`, and `write-excel-file`'s `archiver-node`/`minimatch`, none of which execute in browser UI rendering.) | Medium | Scoped & Fixed | Removed unused packages and replaced `xlsx` with `write-excel-file@4.1.9`; documented remaining transitive build/adapter advisories as non-reachable in the browser SPA runtime. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Password Hashing & Cross-Device Sync | `src/utils/authSecurity.ts`, `src/components/auth/LoginPortalView.tsx` | Uses Web Crypto PBKDF2 with random 16-byte salts (plus iterated SHA-256 fallback on non-HTTPS LAN hosts), constant-time hash comparison, and `mergeRemotePasswordHash` for cross-device consistency. |
| Deleted Account & Offline Resilience | `src/services/firestoreService.ts`, `src/context/AppContext.tsx` | `getAppUserStatusByEmail` distinguishes server-confirmed `not_found` from `unavailable` (offline/quota) so deleted accounts stay blocked without locking out offline users or Super Admin (`quality.engineer.bd@gmail.com`). |
| Browser Security Headers | `netlify.toml` | Enforces `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and restrictive `Permissions-Policy` without blocking preview frames. |
| Input & Export Confinement | `src/utils/exportSecurity.ts` | Escapes dynamic HTML values, strips dangerous tags/handlers/URIs, neutralizes spreadsheet formulas, and strips directory traversal characters from filenames. |
| Firestore Document ID, Claimed Password & Release Validation | `firestore.rules` | Validates document ID formats (`isValidId`), protects `passwordHash` on claimed user accounts from overwrite, locks Super Admin account deletion, and restricts `app_releases` writes. Note: workspace login intentionally operates client-side with PBKDF2 hashes rather than requiring Firebase Auth (`request.auth != null`) so all 1,175 existing reports and GitHub Pages logins stay intact. |

---

## PoC Verification

### 1. Deleted Account Login & Resurrection Prevention
#### Summary
| Field | Value |
|---|---|
| Issue Type | Stale Local Cache Bypass & Deleted User Account Resurrection |
| Impact | High |
| Affected Files | `src/components/auth/LoginPortalView.tsx:170-191`, `src/context/AppContext.tsx:744-774`, `src/services/firestoreService.ts:448-478` |
| Test Scenario | Super Admin deletes `removed.user@nflbd.com`; that user later attempts to sign in or reopen a remembered session in another browser |

#### How It Was Fixed
`getAppUserStatusByEmail` performs a server-confirmed read distinguishing `'not_found'` from `'unavailable'`. Both `LoginPortalView` and `AppContext`'s `runPresenceSync` invoke `shouldBlockDeletedLocalAccount`, clearing stale local entries for deleted `syncedToCloud` accounts before authentication or `syncAppUserRecord` can run, while preserving offline `'unavailable'` fallback and never blocking `quality.engineer.bd@gmail.com`.

#### Conclusion
**Fix Verified** - Removed users cannot re-enter with stale browser storage or recreate their deleted cloud profile, and verified offline/Super Admin paths remain uninterrupted.

---

### 2. Claimed Account Password Hash Immutability & Cache Stripping
#### Summary
| Field | Value |
|---|---|
| Issue Type | Password Hash Exposure in Directory Cache & Overwrite Risk in Rules |
| Impact | High |
| Affected Files | `firestore.rules:124-133`, `src/services/firestoreService.ts:563`, `src/context/AppContext.tsx:1053-1064` |
| Test Scenario | Attempt to update `passwordHash` on an already claimed `app_users` document or inspect `NFL_QMS_CACHED_APP_USERS_V1` in `localStorage` |

#### How It Was Fixed
Updated live `firestore.rules` so once `passwordSetExplicitly == true && ('passwordHash' in resource.data)`, updates cannot alter `passwordHash`, `requiresPasswordSetup`, or `passwordSetExplicitly`. Directory listing methods omit `passwordHash`, and `stripSensitiveUserFields()` removes credential fields before saving directory caches to `localStorage`.

#### Conclusion
**Fix Verified** - Existing user hashes remain protected in Firestore and never leak into shared directory local caches.

---

### 3. Admin Login Password & OTP Bypass Prevention
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Password Verification & Client-Exposed Login Code |
| Impact | High |
| Affected File | `src/components/auth/LoginPortalView.tsx:266-282` |
| Test Scenario | Attempt sign-in as `quality.engineer.bd@gmail.com` with wrong password (`wrongpass`) |

#### Conclusion
**Fix Verified** - Neither wrong/empty passwords nor legacy bypasses can grant Admin workspace access.

---

### 4. Printable Report Script Injection & Spreadsheet Formula Neutralization
#### Summary
| Field | Value |
|---|---|
| Issue Type | XSS in Report Print Output & Formula Injection in `.xlsx` Exports |
| Impact | High |
| Affected Files | `src/utils/exportUtils.ts`, `src/utils/exportSecurity.ts`, `src/components/reports/ReportsView.tsx` |

#### Conclusion
**Fix Verified** - Untrusted strings from PDFs or forms render as safe escaped HTML inside a sandboxed `srcdoc` iframe, and leading `[=+\-@]` spreadsheet formulas are neutralized.
