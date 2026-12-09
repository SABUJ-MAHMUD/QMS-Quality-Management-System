# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 8

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Admin Login Bypass | `src/components/auth/LoginPortalView.tsx` | 148 | Entering the admin email signed in directly without verifying any password, and a client-side OTP mode displayed the login code on screen with an Auto-Fill button. | High | Fixed | Removed the admin password bypass and client-side login OTP bypass; all sign-ins now require salted password hash verification (with a one-time password claim flow for unclaimed accounts). |
| Hardcoded & Plaintext Credentials | `src/components/auth/LoginPortalView.tsx` & `src/utils/authSecurity.ts` | 191 | Default passwords were embedded in client source code, user passwords were saved in plaintext in `localStorage`, and "Remember Credentials" stored reversible Base64 passwords. | High | Fixed | Removed all hardcoded default passwords, implemented salted PBKDF2 (`SHA-256`, 100,000 iterations) hashing in `src/utils/authSecurity.ts`, auto-migrated any legacy plaintext entries on load, and restricted "Remember User ID" to storing email only. |
| Self-Registration Privilege Escalation & Overwrite | `src/components/auth/LoginPortalView.tsx` | 283 | Any visitor could select `Admin` or `QMS Manager` during registration and overwrite the pre-seeded Admin email. | High | Fixed | Removed the privileged role dropdown from self-registration so new accounts receive least-privilege `Viewer` access only, and blocked duplicate registration over any existing account including Admin. |
| Default Role & Unchecked Destructive Actions | `src/context/AppContext.tsx` | 303 | Unauthenticated fallback role defaulted to `Admin`, and `clearAllData` / `updateSettings` did not verify role permissions inside the context methods. | Medium | Fixed | Changed default fallback roles to `Viewer`, persisted active session role inside `sessionStorage`, and enforced `canManageSettings` inside `clearAllData` and `updateSettings`. |
| Unsanitized HTML in Print Export | `src/utils/exportUtils.ts` & `src/components/reports/ReportsView.tsx` | 177 | `printQualityReport` injected unescaped title and report table HTML into `window.open` / `document.write`, allowing malicious PDF/form fields to run scripts. | High | Fixed | Added `escapeHtml` and `sanitizeReportHtml` in `src/utils/exportSecurity.ts`, escaped every report cell in `ReportsView.tsx`, and switched printing to a hidden `iframe` using `srcdoc` with zero inline scripts. |
| Spreadsheet Formula Injection | `src/utils/exportUtils.ts` & `src/utils/exportSecurity.ts` | 53 | Raw text values starting with `=`, `+`, `-`, `@`, or tab/newline characters were written directly into `.xlsx` cells. | Medium | Fixed | Added `sanitizeSpreadsheetCell` to prefix formula-trigger characters with a single quote so spreadsheet apps treat exported cells strictly as text, and sanitized filenames via `sanitizeExportFilename`. |
| Boot Fallback DOM Injection & Native Confirm | `index.html` & `src/components/settings/SettingsView.tsx` | 293 | `showBootFallback` wrote error strings via `root.innerHTML` with an inline `onclick` attribute, and `SettingsView.tsx` used `window.confirm`. | Low | Fixed | Rebuilt `showBootFallback` using `document.createElement`, `textContent`, and `addEventListener`, and replaced `window.confirm` with an in-app confirmation dialog. |
| Outdated & Unused Dependencies | `package.json` | 14 | Direct package `xlsx@0.18.5` had known prototype pollution and regex DoS advisories, and unused template packages (`@google/genai`, `express`, `dotenv`) remained installed. | Medium | Fixed | Removed unused backend/AI template dependencies and replaced `xlsx` with `write-excel-file@4.1.9` in `src/utils/exportUtils.ts`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Password Hashing & Migration | `src/utils/authSecurity.ts` | Uses Web Crypto PBKDF2 with random 16-byte salts (plus iterated SHA-256 fallback on non-HTTPS LAN hosts) and constant-time hash comparison. |
| Browser Security Headers | `netlify.toml` | Enforces `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and restrictive `Permissions-Policy` without blocking preview frames. |
| Input & Export Confinement | `src/utils/exportSecurity.ts` | Escapes dynamic HTML values, strips dangerous tags/handlers/URIs, neutralizes spreadsheet formulas, and strips directory traversal characters from filenames. |
| Firestore Document ID & Release Validation | `firestore.rules` | Validates document ID formats (`isValidId`) across collections and strictly enforces required/allowed fields and string lengths on `app_releases`. Note: workspace login operates client-side without Firebase Authentication to keep GitHub Pages and all 1,175 existing reports accessible across browsers. |

---

## PoC Verification

### 1. Admin Login Password & OTP Bypass Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Password Verification & Client-Exposed Login Code |
| Impact | High |
| Affected File | `src/components/auth/LoginPortalView.tsx:148-228` |
| Test Scenario | Attempt sign-in as `quality.engineer.bd@gmail.com` with wrong password (`wrongpass`) or try to bypass password using an on-screen OTP |

#### How It Was Fixed
Removed the special-case auto-login branch for `quality.engineer.bd@gmail.com` and removed the client-side OTP login mode so every account must pass salted PBKDF2 verification (or complete the one-time password setup when unclaimed).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Sign-in submission arrives at `handleLoginSubmit` (`LoginPortalView.tsx:148`) with `quality.engineer.bd@gmail.com` and `wrongpass` | Enters credential verification |
| 2 | Reaches `verifyPasswordHash(loginPassword, foundUser.passwordHash)` (`LoginPortalView.tsx:191`) calling `verifyPasswordHash` in `src/utils/authSecurity.ts:212` | Constant-time hash mismatch returns `false` |
| 3 | Sets error message and returns early without calling `login()` | **Access Denied** |

#### Conclusion
**Fix Verified** - Neither wrong/empty passwords nor client-displayed OTP codes can grant Admin workspace access.

---

### 2. Self-Registration Privilege Escalation & Admin Overwrite Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-Controlled Role Assignment & Duplicate Account Overwrite |
| Impact | High |
| Affected File | `src/components/auth/LoginPortalView.tsx:283-347` |
| Test Scenario | Submit registration payload for `quality.engineer.bd@gmail.com` or register a new account attempting to obtain `Admin` privileges |

#### How It Was Fixed
Removed the role selection dropdown during self-registration, hardcoded new self-registered accounts to `resolveSelfRegisteredRole()` (`Viewer`), and enforced an unconditional duplicate-email check before creating any user.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Registration form submits at `handleRegisterSubmit` (`LoginPortalView.tsx:283`) | Enters validation |
| 2 | `registeredUsers.some(...)` (`LoginPortalView.tsx:312`) checks whether the email already exists (including `quality.engineer.bd@gmail.com`) | Duplicate email rejected immediately |
| 3 | For a new email, `resolveSelfRegisteredRole()` (`LoginPortalView.tsx:321`) assigns `'Viewer'` and hashes the password via `hashPassword()` | **Handled Safely (Viewer Only)** |

#### Conclusion
**Fix Verified** - Self-registration can never overwrite an existing account or grant Admin/Manager privileges.

---

### 3. Printable Report Script Injection (XSS)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsanitized HTML Interpolation in Report Print Output |
| Impact | High |
| Affected File | `src/utils/exportUtils.ts:177-244`, `src/components/reports/ReportsView.tsx:73-96` |
| Test Scenario | Inspection report containing `<img src=x onerror=alert(1)>` in `reportNumber` or `<script>alert("xss")</script>` in `contentHtml` |

#### How It Was Fixed
Escaped every dynamic report field in `ReportsView.tsx` using `escapeHtml()`, escaped the document title inside `printQualityReport()`, sanitized body HTML with `sanitizeReportHtml()`, and switched output from `window.open`/`document.write` to a hidden `iframe` using `srcdoc`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malicious report metadata enters `ReportsView.tsx:73` (`handlePrint`) or `printQualityReport` (`exportUtils.ts:177`) | Enters print builder |
| 2 | `escapeHtml()` (`exportSecurity.ts:4`) converts `<`, `>`, `"`, `'` to HTML entities, and `sanitizeReportHtml()` (`exportSecurity.ts:19`) strips `<script>`, `<iframe>`, `on*=` handlers, and `javascript:` URIs | Executable tags and handlers removed |
| 3 | Sanitized markup loads into `iframe.srcdoc` and prints cleanly | **Handled Safely** |

#### Conclusion
**Fix Verified** - Untrusted strings from PDFs or forms render only as safe escaped text and cannot execute scripts.

---

### 4. Spreadsheet Formula Injection & Path Traversal in Exports

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unescaped Spreadsheet Formula Cells & Unsanitized Filenames |
| Impact | Medium |
| Affected File | `src/utils/exportUtils.ts:10-175`, `src/utils/exportSecurity.ts:49-68` |
| Test Scenario | Export report containing `=CMD("calc")` in a defect description and filename `../../etc/passwd` |

#### How It Was Fixed
Wrapped every exported string cell with `sanitizeSpreadsheetCell()` and normalized export filenames with `sanitizeExportFilename()` before generating `.xlsx` blobs via `write-excel-file`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Export payload reaches `strCell(...)` (`exportUtils.ts:11`) and `sanitizeExportFilename()` (`exportUtils.ts:127`) | Enters export sanitizer |
| 2 | `sanitizeSpreadsheetCell()` (`exportSecurity.ts:49`) detects leading `[=+\-@]` or control characters and prepends `'`, while `sanitizeExportFilename()` strips path separators and `..` | Payload neutralized to literal text and safe filename |
| 3 | Workbook downloads as a safe `.xlsx` file | **Handled Safely** |

#### Conclusion
**Fix Verified** - Spreadsheet exports cannot trigger formula execution or directory traversal filenames.
