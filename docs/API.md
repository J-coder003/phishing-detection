# Phishing Detection & Cybersecurity Awareness Platform — Backend API Reference

**Audience:** Frontend developer
**Version:** 1.1 · 05 December 2026 (matches the implemented backend)
**Source requirements:** BRD Part B (PH-001 to PH-018)

This document is the contract between the frontend and the backend. If something you need is missing or unclear, ask before you build a workaround.

---

## Table of Contents

1. [Conventions](#1-conventions)
2. [Authentication](#2-authentication)
3. [Roles & Permissions](#3-roles--permissions)
4. [URL Checker](#4-url-checker)
5. [Learning Content](#5-learning-content)
6. [Quizzes & Progress](#6-quizzes--progress)
7. [Suspicious Website Reports](#7-suspicious-website-reports)
8. [Admin: Content](#8-admin-content)
9. [Admin: Detection Rules & Scoring](#9-admin-detection-rules--scoring)
10. [Admin: Reports Review & Scans](#10-admin-reports-review--scans)
11. [Admin: Users, Settings & Audit Log](#11-admin-users-settings--audit-log)
12. [Admin: Statistics](#12-admin-statistics)
13. [Enums Reference](#13-enums-reference)
14. [Error Codes Reference](#14-error-codes-reference)
15. [UI Rules You Must Follow](#15-ui-rules-you-must-follow)
16. [Screen → Endpoint Map](#16-screen--endpoint-map)

---

## 1. Conventions

### Base URL

| Environment | Base URL |
|---|---|
| Local | `http://localhost:4000/api/v1` |
| Staging | `https://staging-api.<domain>/api/v1` (TBC) |
| Production | `https://api.<domain>/api/v1` (TBC) |

All paths below are relative to the base URL. Read it from an env variable (e.g. `VITE_API_BASE_URL`).

### Format

- Requests and responses use JSON (`Content-Type: application/json`).
- Field names are **camelCase**.
- IDs are **UUID strings**.
- Timestamps are **ISO 8601 in UTC** (`2026-12-05T14:30:00.000Z`). Convert to local time in the UI.
- Article bodies are **Markdown** strings. Render them with a Markdown renderer that sanitizes HTML (e.g. `react-markdown`, no raw HTML).

### Response envelope

**Single resource**

```json
{ "data": { ... } }
```

**List (paginated)**

```json
{
  "data": [ ... ],
  "meta": { "page": 1, "pageSize": 20, "total": 134, "totalPages": 7 }
}
```

**Error**

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Some fields are invalid.",
    "details": [
      { "field": "email", "message": "Enter a valid email address." }
    ],
    "requestId": "req_8f2a1c"
  }
}
```

- `code` is stable: use it in your logic. `message` is safe to show to users.
- `details` is only present for field-level validation errors. Map `field` to your form inputs.
- Show `requestId` in error toasts or "contact support" text so bugs can be traced.

### Pagination, sorting, filtering

All list endpoints accept:

| Query param | Default | Notes |
|---|---|---|
| `page` | `1` | 1-based |
| `pageSize` | `20` | Max `100` |
| `sort` | varies | Field name; prefix with `-` for descending, e.g. `-createdAt` |
| `q` | — | Free-text search, where the endpoint lists it |

### HTTP status codes

| Status | Meaning |
|---|---|
| `200` | OK |
| `201` | Created |
| `204` | Success, no body |
| `400` | Validation error / malformed request |
| `401` | Not signed in, or the access token expired |
| `403` | Signed in, but this role is not allowed |
| `404` | Not found (also returned for another user's private records) |
| `409` | Conflict (e.g. email already registered) |
| `422` | Request understood but rejected by a business rule |
| `429` | Rate limited |
| `500` | Server error. Show a generic message plus `requestId` |

### Rate limiting

Every response includes:

```
X-RateLimit-Limit: 20
X-RateLimit-Remaining: 17
X-RateLimit-Reset: 1733409000      (unix seconds)
```

On `429`, the `Retry-After` header gives the number of seconds to wait. Disable the submit button and show a countdown.

Default limits (configurable on the server):

| Endpoint group | Guest (per IP) | Signed in (per user) |
|---|---|---|
| `POST /scans` | 10 / minute | 30 / minute |
| `POST /reports` | 5 / hour | 20 / hour |
| `POST /auth/login` | 5 / 15 min per email+IP | — |
| `POST /auth/forgot-password` | 3 / hour | — |

### CAPTCHA

CAPTCHA is off by default. When the server turns it on for an endpoint (e.g. after abuse), that endpoint returns:

```json
{ "error": { "code": "CAPTCHA_REQUIRED", "message": "Please complete the verification." } }
```

with status `400`. Render the CAPTCHA widget and resend the request with `captchaToken` in the body. The site key is available from `GET /config/public` (see §2.10).

---

## 2. Authentication

### Model

- **Access token:** a JWT returned in the response body. It is valid for **15 minutes**. Keep it **in memory only** (React state or context), not in localStorage.
  Send it with every request: `Authorization: Bearer <accessToken>`.
- **Refresh token:** set by the server as an `httpOnly`, `Secure`, `SameSite=Strict` cookie scoped to `/api/v1/auth`. It is valid for 7 days. You cannot read it from JavaScript, and you don't need to.
- **All requests must send credentials:** `fetch(url, { credentials: 'include' })` or `axios.defaults.withCredentials = true`.

### Recommended client flow

1. On app load, call `POST /auth/refresh`.
   - `200`: you get an access token and the user. The user is signed in.
   - `401`: the user is a guest. This is not an error, so show nothing.
2. On any `401` with code `TOKEN_EXPIRED`, call `POST /auth/refresh` once, then retry the original request. If refresh also fails, clear the user state and send them to login.
   An invalid or expired token returns `401` **even on public endpoints** like `GET /articles`, so the client never silently runs as a guest by mistake. The `/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password` and `/auth/verify-email` endpoints ignore the `Authorization` header.
3. Allow only one refresh in flight at a time. Queue concurrent requests behind it.

### 2.1 Register

`POST /auth/register` · Public

```json
{
  "displayName": "Ada O.",
  "email": "ada@example.com",
  "password": "S3cure-pass!",
  "acceptPrivacyNotice": true
}
```

Validation:
- `displayName`: 2–50 characters
- `email`: valid email, unique
- `password`: minimum 8 characters, with at least one letter and one number
- `acceptPrivacyNotice` must be `true`

`201`

```json
{
  "data": {
    "user": { "id": "…", "displayName": "Ada O.", "email": "ada@example.com", "role": "USER", "emailVerified": false, "createdAt": "…" },
    "accessToken": "eyJ…"
  }
}
```

The refresh cookie is also set. Errors: `409 EMAIL_TAKEN`, `400 VALIDATION_ERROR`.

> Email verification: the backend sends a verification email. Unverified users can still use everything. Show a dismissible banner: "Verify your email to secure your account." (This is pending a stakeholder decision; see BRD D3.)

### 2.2 Login

`POST /auth/login` · Public

```json
{ "email": "ada@example.com", "password": "S3cure-pass!" }
```

`200`: same shape as register.

Errors:
- `401 INVALID_CREDENTIALS`: the message is deliberately generic. Do not say which field was wrong.
- `403 ACCOUNT_SUSPENDED`
- `429 RATE_LIMITED`

### 2.3 Refresh

`POST /auth/refresh` · Uses the refresh cookie, no body

`200`

```json
{ "data": { "user": { … }, "accessToken": "eyJ…" } }
```

`401 REFRESH_INVALID`: treat the user as a guest.

### 2.4 Logout

`POST /auth/logout` · Uses the refresh cookie. Works even if the access token has expired.

`204`. The server revokes the refresh token and clears the cookie. Clear the in-memory token and user.

### 2.5 Current user

`GET /auth/me` · Signed in

```json
{
  "data": {
    "id": "…",
    "displayName": "Ada O.",
    "email": "ada@example.com",
    "role": "USER",
    "status": "ACTIVE",
    "emailVerified": true,
    "createdAt": "2026-12-01T10:00:00.000Z"
  }
}
```

### 2.6 Update profile

`PATCH /auth/me` · Signed in

```json
{ "displayName": "Ada Okafor" }
```

`200`: returns the updated user.

### 2.7 Change password

`POST /auth/change-password` · Signed in

```json
{ "currentPassword": "…", "newPassword": "…" }
```

`204`. Errors: `400 INVALID_CURRENT_PASSWORD`, `400 VALIDATION_ERROR`.
All other sessions are signed out.

### 2.8 Forgot / reset password

`POST /auth/forgot-password` · Public

```json
{ "email": "ada@example.com" }
```

Always returns `204`, even if the email doesn't exist. Show: "If an account exists for that email, we've sent a reset link."

The email links to `{FRONTEND_URL}/reset-password?token=…`. That page calls:

`POST /auth/reset-password` · Public

```json
{ "token": "…", "newPassword": "…" }
```

`204`. Errors: `400 RESET_TOKEN_INVALID` (expired or already used; tokens are valid for 1 hour).

### 2.9 Verify email

The email links to `{FRONTEND_URL}/verify-email?token=…`. That page calls:

`POST /auth/verify-email` · Public

```json
{ "token": "…" }
```

`204` or `400 VERIFY_TOKEN_INVALID`.

`POST /auth/resend-verification` · Signed in → `204`

### 2.10 Public config

`GET /config/public` · Public. Fetch it once at app start.

`captchaProvider` is `"turnstile"`, `"hcaptcha"`, `"recaptcha"` or `null`. It tells you which widget to render when you get `CAPTCHA_REQUIRED`.

```json
{
  "data": {
    "captchaSiteKey": null,
    "captchaProvider": null,
    "disclaimerText": "This result is an automated assessment based on the URL's structure only. It is not a guarantee that a website is safe or legitimate.",
    "privacyNoticeUrl": "/privacy",
    "maxUrlLength": 2048
  }
}
```

---

## 3. Roles & Permissions

| Role (`role` value) | Who |
|---|---|
| *(no token)* | Guest |
| `USER` | Registered user |
| `CONTENT_ADMIN` | Manages articles and quizzes |
| `SECURITY_ADMIN` | Manages detection rules, reviews reports, views stats |
| `SUPER_ADMIN` | Everything, plus users, roles and settings |

**Permission matrix** (✅ = allowed)

| Capability | Guest | USER | CONTENT_ADMIN | SECURITY_ADMIN | SUPER_ADMIN |
|---|---|---|---|---|---|
| Check a URL | ✅ | ✅ | ✅ | ✅ | ✅ |
| Saved scan history | | ✅ | ✅ | ✅ | ✅ |
| Read published content and take quizzes | ✅ | ✅ | ✅ | ✅ | ✅ |
| Quiz attempts saved and progress | | ✅ | ✅ | ✅ | ✅ |
| Report a suspicious site | ✅ | ✅ | ✅ | ✅ | ✅ |
| Manage content and quizzes | | | ✅ | | ✅ |
| Manage detection rules and scoring | | | | ✅ | ✅ |
| Review reports and view all scans | | | | ✅ | ✅ |
| Statistics dashboard | | | ✅ (content stats) | ✅ | ✅ |
| Manage users and roles | | | | | ✅ |
| System settings | | | | | ✅ |
| Audit log | | | | ✅ (read) | ✅ |

The backend enforces every permission. Hiding UI elements is for UX only. Use `user.role` to decide which nav items and routes to show. If the backend returns `403 FORBIDDEN`, show a "You don't have access" page.

---

## 4. URL Checker

Covers PH-001 to PH-009.

### 4.1 Submit a URL for assessment

`POST /scans` · Public (guest or signed in)

```json
{ "url": "http://paypa1-secure-login.com.verify-account.xyz/signin?session=abc123" }
```

Client-side checks to run before sending (the server checks again):
- Not empty after trimming
- Length ≤ `maxUrlLength` (2048)
- If the user omits the scheme (`example.com/login`), send it as typed. The server assumes `http://`.

`201`

```json
{
  "data": {
    "id": "6f1c…",
    "submittedUrl": "http://paypa1-secure-login.com.verify-account.xyz/signin?session=***",
    "normalizedUrl": "http://paypa1-secure-login.com.verify-account.xyz/signin",
    "host": "paypa1-secure-login.com.verify-account.xyz",
    "registrableDomain": "verify-account.xyz",
    "riskLevel": "HIGH",
    "score": 70,
    "indicators": [
      {
        "code": "LOOKALIKE_DOMAIN",
        "title": "Looks like a well-known brand",
        "explanation": "The address contains \"paypa1\", which closely resembles \"paypal.com\". Scammers use lookalike names to trick you.",
        "severity": "HIGH",
        "score": 40
      },
      {
        "code": "KEYWORD",
        "title": "Uses words common in scam links",
        "explanation": "The address contains words often used in fake login and \"account problem\" pages: login, signin, verify, secure, account.",
        "severity": "MEDIUM",
        "score": 15
      },
      {
        "code": "SUSPICIOUS_TLD",
        "title": "Uncommon domain ending",
        "explanation": "The ending \".xyz\" is often used in low-cost scam sites.",
        "severity": "LOW",
        "score": 10
      },
      {
        "code": "NO_HTTPS",
        "title": "Connection is not encrypted",
        "explanation": "This address uses http:// instead of https://. Never enter passwords on unencrypted pages.",
        "severity": "LOW",
        "score": 5
      }
    ],
    "recommendations": [
      "Do not enter passwords, card details or one-time codes on this site.",
      "If you were sent this link, contact the organisation directly using its official website or app.",
      "If you already entered details, change your password immediately and contact your bank if payment details were shared."
    ],
    "disclaimer": "This result is an automated assessment based on the URL's structure only. It is not a guarantee that a website is safe or legitimate.",
    "ruleSetVersion": 1,
    "saved": false,
    "createdAt": "2026-12-05T14:30:00.000Z"
  }
}
```

**Notes**

- `submittedUrl` has its query-string values **masked** (`***`) for privacy. A password in the URL (`user:pass@`) is also masked. The username is kept, because `https://paypal.com@evil.com` is itself the trick the user needs to see. Display this value and never echo back the raw input from your own state after submission.
- `indicators` is sorted by `score`, highest first. It may be **empty**. A LOW result can still have minor indicators. In that case, show the "no indicators" state (see §15).
- `saved` is `true` when the user was signed in and the scan was added to their history.
- `riskLevel` is one of `LOW`, `MEDIUM`, `HIGH`.
- `score` is 0–100 (capped). Showing it is optional. The risk level is the primary display.
- The server **never visits the URL**. It only analyses the text, so responses are fast (target < 3s, usually < 200ms).

**Errors** (`400`, show `message` inline under the input)

| `code` | When |
|---|---|
| `URL_REQUIRED` | Empty input |
| `URL_INVALID` | Can't be parsed as a URL |
| `URL_UNSUPPORTED_SCHEME` | Anything other than `http`/`https` (e.g. `javascript:`, `ftp:`, `data:`) |
| `URL_TOO_LONG` | Longer than `maxUrlLength` |
| `URL_NO_HOST` | No hostname, e.g. `http://` |
| `CAPTCHA_REQUIRED` | See §1 |
| `RATE_LIMITED` (`429`) | See §1 |

### 4.2 My scan history

`GET /scans` · Signed in

Query: `page`, `pageSize`, `riskLevel` (`LOW|MEDIUM|HIGH`), `q` (searches the host), `sort` (default `-createdAt`)

`200`

```json
{
  "data": [
    {
      "id": "6f1c…",
      "submittedUrl": "http://paypa1-secure-login.com.verify-account.xyz/signin?session=***",
      "host": "paypa1-secure-login.com.verify-account.xyz",
      "riskLevel": "HIGH",
      "score": 85,
      "indicatorCount": 4,
      "createdAt": "2026-12-05T14:30:00.000Z"
    }
  ],
  "meta": { "page": 1, "pageSize": 20, "total": 1, "totalPages": 1 }
}
```

Only the caller's own scans are returned.

### 4.3 Scan detail

`GET /scans/:id` · Signed in, owner only

`200`: the same shape as the response to `POST /scans`. Returns `404 NOT_FOUND` if the scan belongs to someone else.

### 4.4 Delete a scan from history

`DELETE /scans/:id` · Signed in, owner only → `204`

### 4.5 Clear history

`DELETE /scans` · Signed in → `204` (deletes all of the caller's scans)

---

## 5. Learning Content

Covers PH-010.

### 5.1 List categories

`GET /categories` · Public

```json
{
  "data": [
    { "id": "…", "slug": "phishing-basics", "name": "Phishing Basics", "description": "…", "articleCount": 6, "sortOrder": 1 }
  ]
}
```

This endpoint is not paginated. It returns all categories that have published content, ordered by `sortOrder`.

### 5.2 List articles

`GET /articles` · Public

Query: `page`, `pageSize`, `category` (slug), `q` (title and summary search), `sort` (default `-publishedAt`)

```json
{
  "data": [
    {
      "id": "…",
      "slug": "how-to-spot-a-fake-login-page",
      "title": "How to spot a fake login page",
      "summary": "Five checks to do before typing your password anywhere.",
      "category": { "slug": "phishing-basics", "name": "Phishing Basics" },
      "coverImageUrl": null,
      "readingTimeMinutes": 4,
      "publishedAt": "2026-11-20T09:00:00.000Z"
    }
  ],
  "meta": { … }
}
```

Only `PUBLISHED` articles are returned.

### 5.3 Article detail

`GET /articles/:slug` · Public

```json
{
  "data": {
    "id": "…",
    "slug": "how-to-spot-a-fake-login-page",
    "title": "How to spot a fake login page",
    "summary": "…",
    "body": "## 1. Check the domain\n\nLook at the part right before …",
    "category": { "slug": "phishing-basics", "name": "Phishing Basics" },
    "coverImageUrl": null,
    "readingTimeMinutes": 4,
    "author": { "displayName": "Security Team" },
    "relatedQuizId": "…",
    "publishedAt": "…",
    "updatedAt": "…"
  }
}
```

`relatedQuizId` may be `null`. It is only returned when that quiz is published. When present, show a "Test yourself" button.

### 5.4 Mark article as read

`POST /articles/:slug/read` · Signed in → `204`

Call this when the user scrolls to the end of the article or has been on it for 30 seconds or more. It feeds into progress (§6.5). The call is idempotent.

---

## 6. Quizzes & Progress

Covers PH-011 and PH-012.

### 6.1 List quizzes

`GET /quizzes` · Public

Query: `page`, `pageSize`, `category` (slug)

```json
{
  "data": [
    {
      "id": "…",
      "title": "Phishing Basics Quiz",
      "description": "10 questions · about 5 minutes",
      "category": { "slug": "phishing-basics", "name": "Phishing Basics" },
      "questionCount": 10,
      "passMarkPercent": 70,
      "myBestScorePercent": 80,
      "myAttemptCount": 2
    }
  ],
  "meta": { … }
}
```

`myBestScorePercent` and `myAttemptCount` are `null` for guests.

### 6.2 Get a quiz to take

`GET /quizzes/:id` · Public

```json
{
  "data": {
    "id": "…",
    "title": "Phishing Basics Quiz",
    "description": "…",
    "passMarkPercent": 70,
    "questions": [
      {
        "id": "q1",
        "type": "SINGLE_CHOICE",
        "text": "Which of these is the real domain in https://login.bank.com.secure-check.net?",
        "imageUrl": null,
        "options": [
          { "id": "o1", "text": "bank.com" },
          { "id": "o2", "text": "secure-check.net" },
          { "id": "o3", "text": "login.bank.com" }
        ]
      },
      {
        "id": "q2",
        "type": "MULTIPLE_CHOICE",
        "text": "Select ALL signs of a phishing email.",
        "imageUrl": null,
        "options": [ … ]
      }
    ]
  }
}
```

**This response never includes correct answers.** Questions come in their configured order. For `MULTIPLE_CHOICE` questions, render checkboxes and tell the user to "select all that apply". `TRUE_FALSE` questions have two options.

### 6.3 Submit answers

`POST /quizzes/:id/attempts` · Public (guest attempts are scored but not saved)

```json
{
  "answers": [
    { "questionId": "q1", "optionIds": ["o2"] },
    { "questionId": "q2", "optionIds": ["o4", "o6"] }
  ],
  "startedAt": "2026-12-05T14:20:00.000Z"
}
```

Every question must be answered. Otherwise the server returns `400 QUIZ_INCOMPLETE`, with one `details` entry per missing question (`field` is the `questionId`).

`SINGLE_CHOICE` and `TRUE_FALSE` questions need exactly one option. Option IDs from another question are rejected with `400 VALIDATION_ERROR`.

`201`

```json
{
  "data": {
    "attemptId": "…",
    "quizId": "…",
    "scorePercent": 80,
    "correctCount": 8,
    "totalCount": 10,
    "passed": true,
    "saved": true,
    "results": [
      {
        "questionId": "q1",
        "correct": true,
        "selectedOptionIds": ["o2"],
        "correctOptionIds": ["o2"],
        "explanation": "The real domain is the part right before the first single slash: secure-check.net. Everything to its left is a subdomain."
      }
    ],
    "completedAt": "2026-12-05T14:25:12.000Z"
  }
}
```

Each result also contains `questionText`, `type` and `options` (`[{ id, text }]`), so a results page can be rendered from this response alone, including from history later.

For guests, `attemptId` is `null` and `saved` is `false`.

Show per-question feedback using `correct`, `correctOptionIds` and `explanation`.

Past attempts store a snapshot. If an admin later edits the quiz, old attempts keep their questions and scores.

### 6.4 My quiz attempts

`GET /me/quiz-attempts` · Signed in

Query: `page`, `pageSize`, `quizId`

```json
{
  "data": [
    { "attemptId": "…", "quiz": { "id": "…", "title": "Phishing Basics Quiz" }, "scorePercent": 80, "passed": true, "completedAt": "…" }
  ],
  "meta": { … }
}
```

`GET /me/quiz-attempts/:attemptId` · Signed in, owner only → same shape as the 6.3 response.

### 6.5 My progress (dashboard)

`GET /me/progress` · Signed in

```json
{
  "data": {
    "articlesRead": 7,
    "articlesTotal": 18,
    "quizzesPassed": 2,
    "quizzesTotal": 5,
    "averageScorePercent": 74,
    "firstAttemptAveragePercent": 60,
    "latestAttemptAveragePercent": 82,
    "scansTotal": 14,
    "scansByRisk": { "LOW": 6, "MEDIUM": 5, "HIGH": 3 },
    "byCategory": [
      { "slug": "phishing-basics", "name": "Phishing Basics", "articlesRead": 4, "articlesTotal": 6, "bestQuizScorePercent": 80 }
    ]
  }
}
```

`firstAttemptAveragePercent` and `latestAttemptAveragePercent` let you show improvement over time (BRD B11).

---

## 7. Suspicious Website Reports

Covers PH-015.

### 7.1 Report a site

`POST /reports` · Public

```json
{
  "url": "http://paypa1-secure-login.com.verify-account.xyz/signin",
  "reason": "PHISHING",
  "comment": "Got this link by SMS claiming my account is locked.",
  "scanId": "6f1c…"
}
```

- `reason` is required. See the `ReportReason` enum in §13.
- `comment` is optional, up to 1000 characters.
- `scanId` is optional. Include it when the user reports from a result page.

Useful placements: a "Report this site" button on every scan result, and a "This looks wrong" (false positive) action that sends `reason: "FALSE_POSITIVE"`.

`201`

```json
{ "data": { "id": "…", "status": "PENDING", "createdAt": "…" } }
```

Errors: the same URL validation codes as §4.1, plus `409 DUPLICATE_REPORT` if the same user or IP reported the same domain in the last 24 hours.

### 7.2 My reports

`GET /me/reports` · Signed in

```json
{
  "data": [
    { "id": "…", "url": "…", "domain": "verify-account.xyz", "reason": "PHISHING", "status": "CONFIRMED", "createdAt": "…", "reviewedAt": "…" }
  ],
  "meta": { … }
}
```

Users see the status but not the internal review notes.

---

## 8. Admin: Content

Covers PH-013. Role: `CONTENT_ADMIN` or `SUPER_ADMIN`. All paths start with `/admin`.

### 8.1 Categories

| Method & path | Body / notes |
|---|---|
| `GET /admin/categories` | All categories, including empty ones |
| `POST /admin/categories` | `{ "name", "slug"?, "description"?, "sortOrder"? }`. If `slug` is omitted, it is generated from `name` |
| `PATCH /admin/categories/:id` | Any of the fields above |
| `DELETE /admin/categories/:id` | `409 CATEGORY_NOT_EMPTY` if articles or quizzes still use it |

### 8.2 Articles

`GET /admin/articles`

Query: `page`, `pageSize`, `status` (`DRAFT|PUBLISHED|ARCHIVED`), `category`, `q`, `sort`

Returns all statuses. Each item has the same shape as the public article, plus `status`, `createdBy`, `updatedBy`, `createdAt` and `updatedAt`.

`GET /admin/articles/:id` returns the full article in any status.

`POST /admin/articles`

```json
{
  "title": "How to spot a fake login page",
  "slug": "how-to-spot-a-fake-login-page",
  "summary": "…",
  "body": "Markdown…",
  "categoryId": "…",
  "coverImageUrl": null,
  "relatedQuizId": null
}
```

New articles are created as `DRAFT` → `201`. Returns `409 SLUG_TAKEN` if the slug is already used.

`PATCH /admin/articles/:id`: any subset of the fields above → `200`

**Status transitions** (each one is audit-logged):

| Endpoint | Transition |
|---|---|
| `POST /admin/articles/:id/publish` | `DRAFT` or `ARCHIVED` → `PUBLISHED` |
| `POST /admin/articles/:id/unpublish` | `PUBLISHED` → `DRAFT` |
| `POST /admin/articles/:id/archive` | any → `ARCHIVED` |

An invalid transition returns `422 INVALID_STATUS_TRANSITION`.

`DELETE /admin/articles/:id` works only on `DRAFT` articles (`422` otherwise). Archive published content instead of deleting it.

### 8.3 Image upload

`POST /admin/uploads` · `multipart/form-data`, field `file`

- Accepted types: `image/png`, `image/jpeg`, `image/webp`
- Maximum size: 2 MB

`201`

```json
{ "data": { "url": "https://cdn…/uploads/abc.webp" } }
```

Use the URL in `coverImageUrl` or inside Markdown (`![alt](url)`).

### 8.4 Quizzes

`GET /admin/quizzes`: same query params as articles. Returns all statuses.

`GET /admin/quizzes/:id`: includes correct answers, explanations and `attemptCount`. Its shape matches the `POST` body plus `id`, `status`, `category: { id, slug, name }`, `publishedAt`, `createdAt` and `updatedAt`. Every question and option has an `id`.

`POST /admin/quizzes` (the whole quiz in one payload)

```json
{
  "title": "Phishing Basics Quiz",
  "description": "…",
  "categoryId": "…",
  "passMarkPercent": 70,
  "questions": [
    {
      "type": "SINGLE_CHOICE",
      "text": "Which of these is the real domain…?",
      "imageUrl": null,
      "explanation": "The real domain is…",
      "options": [
        { "text": "bank.com", "isCorrect": false },
        { "text": "secure-check.net", "isCorrect": true },
        { "text": "login.bank.com", "isCorrect": false }
      ]
    }
  ]
}
```

Validation:
- At least 1 question
- 2–6 options per question
- `SINGLE_CHOICE` and `TRUE_FALSE` questions have exactly 1 correct option
- `MULTIPLE_CHOICE` questions have at least 1 correct option

`PUT /admin/quizzes/:id` replaces the whole quiz, using the same body as `POST`. To keep an existing question or option, include its `id`.

> Editing a published quiz that already has attempts creates a new internal version. Past attempts keep their original scores. You don't need to do anything differently.

Status transitions work the same way as for articles:

- `POST /admin/quizzes/:id/publish`
- `POST /admin/quizzes/:id/unpublish`
- `POST /admin/quizzes/:id/archive`
- `DELETE /admin/quizzes/:id` (drafts only; `422 QUIZ_HAS_ATTEMPTS` if anyone has taken it, in which case archive it instead)

---

## 9. Admin: Detection Rules & Scoring

Covers PH-004, PH-005 and PH-014. Role: `SECURITY_ADMIN` or `SUPER_ADMIN`.

### How scoring works (show this on the rules page)

1. Every **enabled** rule is checked against the URL.
2. The scores of all matching rules are added together. The total is capped at 100.
3. The total maps to a risk level using the thresholds:
   - `score < mediumThreshold` → `LOW`
   - `mediumThreshold ≤ score < highThreshold` → `MEDIUM`
   - `score ≥ highThreshold` → `HIGH`
4. Defaults: `mediumThreshold = 30`, `highThreshold = 60`.
5. Some rules have `forceHigh: true`. When one of them matches, the result is `HIGH` regardless of the total.

### 9.1 List rules

`GET /admin/rules`

Query: `enabled` (`true|false`), `type`, `q`

```json
{
  "data": [
    {
      "id": "…",
      "type": "LOOKALIKE_DOMAIN",
      "name": "Lookalike of popular brands",
      "description": "Flags hosts that closely resemble a protected brand domain.",
      "userTitle": "Looks like a well-known brand",
      "userExplanation": "The address contains \"{match}\", which closely resembles \"{target}\". Scammers use lookalike names to trick you.",
      "severity": "HIGH",
      "score": 40,
      "forceHigh": false,
      "enabled": true,
      "config": { "targets": ["paypal.com", "gtbank.com", "firstbank.com"], "maxEditDistance": 2 },
      "version": 3,
      "matchCount30d": 412,
      "updatedBy": { "id": "…", "displayName": "Sec Admin" },
      "updatedAt": "…"
    }
  ],
  "meta": { … }
}
```

- `userTitle` and `userExplanation` are the plain-language texts that end users see (PH-006).
- `userTitle` and `userExplanation` can contain placeholders that the server fills in: `{match}`, `{target}`, `{value}`, `{limit}`, `{host}`, `{tld}`, `{domain}`. `{host}` and `{domain}` (the real registrable domain) are always available. The others depend on the rule type: `GET /admin/rules/types` lists them per type in `placeholders`. Show them as hints next to the text field.

### 9.2 Rule types and their `config` schema

Build the rule form dynamically from `type`. `GET /admin/rules/types` returns this table as JSON, so you can render the form generically:

```json
{
  "data": [
    {
      "type": "KEYWORD",
      "label": "Suspicious words",
      "description": "…",
      "fields": [
        { "name": "keywords", "label": "Keywords", "kind": "stringList" },
        { "name": "location", "label": "Where to look", "kind": "enum", "options": ["HOST", "PATH", "ANY"] },
        { "name": "minMatches", "label": "Minimum different keywords to trigger", "kind": "number", "min": 1, "max": 20 }
      ],
      "defaultConfig": { "keywords": ["login", "verify"], "location": "ANY", "minMatches": 2 },
      "placeholders": ["match", "value"]
    }
  ]
}
```

`kind` is one of `number`, `boolean`, `stringList`, `numberList` or `enum`. Fields may also have `help`, `min`, `max` and `step`.

| `type` | What it detects | `config` fields |
|---|---|---|
| `IP_HOST` | Host is an IP address instead of a domain | `{ "includeIpv6": true }` |
| `URL_LENGTH` | URL is unusually long | `{ "maxLength": 75 }` |
| `SUBDOMAIN_DEPTH` | Too many subdomain levels | `{ "maxDepth": 3 }` |
| `MISLEADING_SUBDOMAIN` | A brand name appears in a subdomain but not in the registrable domain | `{ "brands": ["paypal", "gtbank", "microsoft"] }` |
| `LOOKALIKE_DOMAIN` | Typosquatting or homoglyphs (e.g. `paypa1`, `rn` for `m`) | `{ "targets": ["paypal.com"], "maxEditDistance": 2 }` |
| `PUNYCODE` | Internationalised domain (`xn--`) that could hide lookalike characters | `{}` |
| `URL_SHORTENER` | A known link-shortening service | `{ "domains": ["bit.ly", "tinyurl.com", "t.co"] }` |
| `SUSPICIOUS_TLD` | High-abuse domain endings | `{ "tlds": ["xyz", "top", "click", "zip"] }` |
| `KEYWORD` | Suspicious words in the host or path | `{ "keywords": ["login", "verify", "secure", "update", "account"], "location": "HOST\|PATH\|ANY", "minMatches": 2 }` |
| `AT_SYMBOL` | `@` in the URL, which hides the real destination | `{}` |
| `NO_HTTPS` | Uses `http://` | `{}` |
| `NON_STANDARD_PORT` | Explicit unusual port | `{ "allowedPorts": [80, 443] }` |
| `EXCESSIVE_HYPHENS` | Many hyphens in the domain | `{ "maxHyphens": 3 }` |
| `ENCODED_CHARS` | Heavy percent-encoding or obfuscation | `{ "maxEncodedRatio": 0.2 }` |
| `DOUBLE_SLASH_REDIRECT` | `//` in the path, or a redirect parameter pointing to another domain | `{ "paramNames": ["url", "redirect", "next", "continue"] }` |
| `DOMAIN_BLOCKLIST` | Domain is in the admin-confirmed blocklist (see §10.1) | `{}`. Usually `forceHigh: true` |
| `DOMAIN_ALLOWLIST` | Domain is a known legitimate domain | `{ "domains": ["google.com"] }`. Use a **negative** `score` (e.g. `-30`). The result can still never say "safe" |

### 9.3 Create / update / toggle rules

`POST /admin/rules`

```json
{
  "type": "SUSPICIOUS_TLD",
  "name": "High-abuse TLDs",
  "description": "…",
  "userTitle": "Uncommon domain ending",
  "userExplanation": "The ending \".{tld}\" is often used in low-cost scam sites.",
  "severity": "LOW",
  "score": 10,
  "forceHigh": false,
  "enabled": true,
  "config": { "tlds": ["xyz", "top"] }
}
```

- `score`: integer from −50 to 100
- `config` is validated against the schema for `type`. Errors come back as `details` with `field: "config.tlds"` etc.

`PATCH /admin/rules/:id`: any subset of the fields above. Each save increments `version`. `type` cannot be changed.

`POST /admin/rules/:id/enable` → `200` · `POST /admin/rules/:id/disable` → `200`

`DELETE /admin/rules/:id` → `204`. Prefer disabling a rule over deleting it.

`GET /admin/rules/:id/history` lists previous versions (who changed what, and when) for a diff view:

```json
{ "data": [ { "version": 2, "changes": { "score": [30, 40] }, "changedBy": { … }, "changedAt": "…" } ] }
```

Changes take effect for the **next** scan.

### 9.4 Test rules (dry run)

`POST /admin/rules/test`

```json
{
  "url": "http://paypa1.com.verify.xyz",
  "rule": { "...optional unsaved rule, same shape as POST..." }
}
```

Returns the same shape as `POST /scans`, with `id: null` and `saved: false`. Nothing is saved. If `rule` is included, the server evaluates the active rule set **plus** that draft rule. Use this for a "Test" button in the rule editor.

### 9.5 Scoring thresholds

`GET /admin/scoring`

```json
{ "data": { "mediumThreshold": 30, "highThreshold": 60, "updatedBy": { … }, "updatedAt": "…" } }
```

`PUT /admin/scoring`

```json
{ "mediumThreshold": 30, "highThreshold": 60 }
```

Requires `0 < mediumThreshold < highThreshold ≤ 100`.

### 9.6 Recommendations per risk level

`GET /admin/recommendations` returns `{ "LOW": [string], "MEDIUM": [string], "HIGH": [string] }`

`PUT /admin/recommendations`: same shape. Each level needs at least 1 item.

---

## 10. Admin: Reports Review & Scans

Covers PH-015 and PH-018. Role: `SECURITY_ADMIN` or `SUPER_ADMIN`.

### 10.1 Reports queue

`GET /admin/reports`

Query: `status` (`PENDING` (default) `| NEEDS_INFO | CONFIRMED | REJECTED | ALL`), `reason`, `q` (domain), `page`, `pageSize`, `sort` (`createdAt | domain`)

```json
{
  "data": [
    {
      "id": "…",
      "url": "…",
      "domain": "verify-account.xyz",
      "reason": "PHISHING",
      "comment": "…",
      "reporter": { "id": "…", "displayName": "Ada O." },
      "scan": { "id": "…", "riskLevel": "HIGH", "score": 85 },
      "sameDomainReportCount": 6,
      "status": "PENDING",
      "createdAt": "…"
    }
  ],
  "meta": { … }
}
```

`reporter` is `null` for guest reports.

`GET /admin/reports/:id`: full detail, including `reviewNotes`, `reviewedBy` and `reviewedAt`.

`POST /admin/reports/:id/review`

```json
{
  "decision": "CONFIRMED",
  "reviewNotes": "Credential-harvesting page imitating PayPal.",
  "addToBlocklist": true
}
```

- `decision` is one of `CONFIRMED`, `REJECTED` or `NEEDS_INFO`.
- `addToBlocklist` is only allowed with `CONFIRMED`. It adds the domain to the blocklist used by the `DOMAIN_BLOCKLIST` rule.

### 10.2 Blocklist

| Method & path | Notes |
|---|---|
| `GET /admin/blocklist?q=&page=` | Items: `{ id, domain, source: "REPORT"\|"MANUAL", reportId?, addedBy, createdAt, note }` |
| `POST /admin/blocklist` | `{ "domain": "evil.xyz", "note": "…" }`. A pasted URL is accepted and reduced to its host. Returns `409 DUPLICATE_BLOCKLIST_ENTRY` if the domain is already listed |
| `DELETE /admin/blocklist/:id` | `204` |

### 10.3 All scans (monitoring)

`GET /admin/scans`

Query: `riskLevel`, `q` (host), `from`, `to` (ISO dates), `indicator` (indicator code), `page`, `pageSize`

Items have the same shape as §4.2, plus `user: { id, displayName } | null`.

`GET /admin/scans/:id` returns the full scan.

---

## 11. Admin: Users, Settings & Audit Log

Covers PH-016 and PH-017.

### 11.1 Users

Role: `SUPER_ADMIN`

`GET /admin/users`

Query: `q` (name or email), `role`, `status`, `page`, `pageSize`, `sort`

```json
{
  "data": [
    { "id": "…", "displayName": "Ada O.", "email": "ada@example.com", "role": "USER", "status": "ACTIVE", "emailVerified": true, "lastLoginAt": "…", "createdAt": "…" }
  ],
  "meta": { … }
}
```

`GET /admin/users/:id`: the user, plus `stats: { scans, quizAttempts, reports }`.

`POST /admin/users` creates an admin account:

```json
{ "displayName": "…", "email": "…", "role": "CONTENT_ADMIN" }
```

The server emails a set-password link (the same flow as reset password).

`PATCH /admin/users/:id/role`

```json
{ "role": "SECURITY_ADMIN" }
```

`PATCH /admin/users/:id/status`

```json
{ "status": "SUSPENDED", "reason": "…" }
```

Suspending a user signs them out everywhere.

`POST /admin/users/:id/reset-password` → `204`. Sends the user a reset email.

Guard rails (these return `422`):
- `CANNOT_MODIFY_SELF`: a super admin cannot change their own role or status.
- `LAST_SUPER_ADMIN`: the last active super admin cannot be demoted or suspended.

### 11.2 System settings

Role: `SUPER_ADMIN`

`GET /admin/settings`

```json
{
  "data": {
    "disclaimerText": "…",
    "captchaEnabled": { "scans": false, "reports": false, "register": false },
    "rateLimits": { "scansGuestPerMinute": 10, "scansUserPerMinute": 30, "reportsGuestPerHour": 5, "reportsUserPerHour": 20 },
    "retention": { "guestScansDays": 30, "userScansDays": 365, "auditLogDays": 730 },
    "maxUrlLength": 2048,
    "captchaAvailable": false,
    "updatedBy": { "id": "…", "displayName": "…" },
    "updatedAt": "…"
  }
}
```

`PATCH /admin/settings`: any subset of the fields above, nested. For example, `{ "retention": { "guestScansDays": 14 } }` changes only that one value. `captchaAvailable`, `updatedBy` and `updatedAt` are read-only.

Enabling any `captchaEnabled` flag returns `422 CAPTCHA_NOT_CONFIGURED` when the server has no CAPTCHA keys (`captchaAvailable: false`). Disable those toggles in the UI when that's the case.

### 11.3 Audit log

Roles: `SECURITY_ADMIN` (read) and `SUPER_ADMIN`

`GET /admin/audit-logs`

Query: `actorId`, `action`, `entityType`, `entityId`, `from`, `to`, `page`, `pageSize` (sorted `-createdAt`)

```json
{
  "data": [
    {
      "id": "…",
      "actor": { "id": "…", "displayName": "Sec Admin", "role": "SECURITY_ADMIN" },
      "action": "RULE_UPDATED",
      "entityType": "RULE",
      "entityId": "…",
      "summary": "Changed score from 30 to 40 on \"Lookalike of popular brands\"",
      "metadata": { "changes": { "score": [30, 40] } },
      "ipAddress": "102.89.x.x",
      "createdAt": "…"
    }
  ],
  "meta": { … }
}
```

The audit log is read-only. Nothing can edit or delete entries. The `action` values are listed in §13.

---

## 12. Admin: Statistics

Covers PH-018. Roles: `SECURITY_ADMIN`, `SUPER_ADMIN`, and `CONTENT_ADMIN` (content section only).

`GET /admin/stats/overview?from=2026-11-01&to=2026-12-05`

The default range is the last 30 days.

```json
{
  "data": {
    "range": { "from": "…", "to": "…" },
    "scans": {
      "total": 5230,
      "rejected": 84,
      "successRatePercent": 98.4,
      "medianResponseMs": 42,
      "byRisk": { "LOW": 3100, "MEDIUM": 1400, "HIGH": 730 },
      "guestVsUser": { "guest": 3900, "user": 1330 },
      "topIndicators": [ { "code": "NO_HTTPS", "title": "Connection is not encrypted", "count": 1820 } ],
      "topDomains": [ { "domain": "verify-account.xyz", "count": 41, "maxRisk": "HIGH" } ]
    },
    "users": { "total": 820, "newInRange": 112, "activeInRange": 390 },
    "learning": {
      "articleReads": 2400,
      "quizAttempts": 960,
      "usersCompletedAtLeastOneQuiz": 410,
      "averageScorePercent": 71,
      "averageImprovementPercent": 14
    },
    "reports": { "total": 140, "pending": 22, "reviewed": 118, "reviewedPercent": 84.3, "confirmed": 77 }
  }
}
```

`CONTENT_ADMIN` receives only `range`, `users` and `learning`.

`GET /admin/stats/timeseries?metric=scans&interval=day&from=&to=`

- `metric`: `scans | scansHigh | registrations | quizAttempts | reports`
- `interval`: `day | week | month`

```json
{
  "data": [ { "date": "2026-12-01", "value": 180 }, { "date": "2026-12-02", "value": 204 } ],
  "meta": { "metric": "scans", "interval": "day", "timezone": "Africa/Lagos", "from": "…", "to": "…" }
}
```

- Buckets are in West Africa Time, and empty buckets are returned as `0`, so the series has no gaps.
- `CONTENT_ADMIN` may only request `registrations` and `quizAttempts`. Other metrics return `403`.
- `from` and `to` accept a date (`2026-12-01`) or a full ISO timestamp. A plain-date `to` includes that whole day.
- In the overview, averages and percentages (e.g. `medianResponseMs`, `reviewedPercent`) are `null` when there's no data in the range.

---

## 13. Enums Reference

```ts
type Role = 'USER' | 'CONTENT_ADMIN' | 'SECURITY_ADMIN' | 'SUPER_ADMIN';
type UserStatus = 'ACTIVE' | 'SUSPENDED';

type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';
type Severity = 'LOW' | 'MEDIUM' | 'HIGH';

type ContentStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';   // articles and quizzes
type QuestionType = 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'TRUE_FALSE';

type ReportReason =
  | 'PHISHING'          // "Tries to steal logins or personal info"
  | 'SCAM'              // "Fake shop, investment or prize scam"
  | 'MALWARE'           // "Tries to download harmful files"
  | 'IMPERSONATION'     // "Pretends to be a bank, school or company"
  | 'FALSE_POSITIVE'    // "This site is legitimate but was flagged"
  | 'OTHER';
type ReportStatus = 'PENDING' | 'NEEDS_INFO' | 'CONFIRMED' | 'REJECTED';

type RuleType =
  | 'IP_HOST' | 'URL_LENGTH' | 'SUBDOMAIN_DEPTH' | 'MISLEADING_SUBDOMAIN'
  | 'LOOKALIKE_DOMAIN' | 'PUNYCODE' | 'URL_SHORTENER' | 'SUSPICIOUS_TLD'
  | 'KEYWORD' | 'AT_SYMBOL' | 'NO_HTTPS' | 'NON_STANDARD_PORT'
  | 'EXCESSIVE_HYPHENS' | 'ENCODED_CHARS' | 'DOUBLE_SLASH_REDIRECT'
  | 'DOMAIN_BLOCKLIST' | 'DOMAIN_ALLOWLIST';

type AuditAction =
  | 'USER_CREATED' | 'USER_ROLE_CHANGED' | 'USER_SUSPENDED' | 'USER_REACTIVATED' | 'USER_PASSWORD_RESET_SENT'
  | 'ARTICLE_CREATED' | 'ARTICLE_UPDATED' | 'ARTICLE_PUBLISHED' | 'ARTICLE_UNPUBLISHED' | 'ARTICLE_ARCHIVED' | 'ARTICLE_DELETED'
  | 'QUIZ_CREATED' | 'QUIZ_UPDATED' | 'QUIZ_PUBLISHED' | 'QUIZ_UNPUBLISHED' | 'QUIZ_ARCHIVED' | 'QUIZ_DELETED'
  | 'CATEGORY_CREATED' | 'CATEGORY_UPDATED' | 'CATEGORY_DELETED'
  | 'RULE_CREATED' | 'RULE_UPDATED' | 'RULE_ENABLED' | 'RULE_DISABLED' | 'RULE_DELETED'
  | 'SCORING_UPDATED' | 'RECOMMENDATIONS_UPDATED'
  | 'REPORT_REVIEWED' | 'BLOCKLIST_ADDED' | 'BLOCKLIST_REMOVED'
  | 'SETTINGS_UPDATED' | 'UPLOAD_CREATED';
```

Suggested colours for risk levels (meet WCAG AA, and always pair the colour with a text label and an icon, never colour alone):

| Level | Colour | Label |
|---|---|---|
| `LOW` | Green `#1E7B34` | Low risk |
| `MEDIUM` | Amber `#9A5B00` | Medium risk: be careful |
| `HIGH` | Red `#B3261E` | High risk: likely phishing |

---

## 14. Error Codes Reference

| Code | HTTP | Where |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Any form. See `details[]` |
| `CAPTCHA_REQUIRED` | 400 | Scans, reports, register |
| `URL_REQUIRED` / `URL_INVALID` / `URL_UNSUPPORTED_SCHEME` / `URL_TOO_LONG` / `URL_NO_HOST` | 400 | Scans, reports, rule test |
| `QUIZ_INCOMPLETE` | 400 | Quiz submit |
| `INVALID_CURRENT_PASSWORD` | 400 | Change password |
| `RESET_TOKEN_INVALID` / `VERIFY_TOKEN_INVALID` | 400 | Reset / verify pages |
| `UNAUTHENTICATED` | 401 | No token on a protected route → login |
| `TOKEN_EXPIRED` | 401 | Refresh, then retry |
| `REFRESH_INVALID` | 401 | Treat as guest |
| `INVALID_CREDENTIALS` | 401 | Login |
| `FORBIDDEN` | 403 | Role not allowed |
| `ACCOUNT_SUSPENDED` | 403 | Login / any call |
| `NOT_FOUND` | 404 | Any |
| `EMAIL_TAKEN` / `SLUG_TAKEN` / `DUPLICATE_REPORT` / `CATEGORY_NOT_EMPTY` / `DUPLICATE_BLOCKLIST_ENTRY` | 409 | See the relevant sections |
| `INVALID_STATUS_TRANSITION` / `QUIZ_HAS_ATTEMPTS` / `CANNOT_MODIFY_SELF` / `LAST_SUPER_ADMIN` / `CAPTCHA_NOT_CONFIGURED` | 422 | Admin |
| `RATE_LIMITED` | 429 | Use `Retry-After` |
| `INTERNAL_ERROR` | 500 | Generic message plus `requestId` |

---

## 15. UI Rules You Must Follow

These rules come directly from the BRD (B1, B8 and PH-006 to PH-008). They are requirements, not suggestions.

1. **Never say a site is safe.** Never use "Safe", "Verified", "Legitimate", "Trusted", a green tick with "OK", or similar wording for any result.
2. **LOW with indicators:** "Low risk. We found a few minor warning signs." Then list them.
3. **LOW with no indicators (`indicators: []`):** "Low risk. No warning signs were detected by our checks." This exact meaning is required by acceptance criterion B13. Follow it with the disclaimer.
4. **Always show `disclaimer`** on every result. Place it next to the result, not hidden in a footer or tooltip.
5. **Always show `recommendations`** for the result.
6. **Each indicator** shows its `title` and `explanation`. `severity` can drive an icon. Don't show rule `code`s to end users.
7. **Never render the submitted URL as a clickable link** anywhere, in the user UI or the admin UI. Render it as plain text in a monospace style, with `word-break: break-all`. Don't fetch favicons or previews for it.
8. **Indicator text is plain text.** Don't render it as HTML.
9. **The scan input** has a visible `<label>`, works when you press Enter, shows a loading state, and announces the result with `aria-live="polite"`.
10. **Guests** see a "Sign in to save your scan history and track your progress" prompt under results and quiz scores (`saved: false`).

---

## 16. Screen → Endpoint Map

| Screen | Endpoints |
|---|---|
| App boot | `GET /config/public`, `POST /auth/refresh` |
| Home / URL checker | `POST /scans` |
| Scan result | (response of `POST /scans`) · `POST /reports` |
| Sign up / Sign in | `POST /auth/register`, `POST /auth/login` |
| Forgot / Reset password | `POST /auth/forgot-password`, `POST /auth/reset-password` |
| Verify email | `POST /auth/verify-email`, `POST /auth/resend-verification` |
| Profile / settings | `GET/PATCH /auth/me`, `POST /auth/change-password`, `POST /auth/logout` |
| My scan history | `GET /scans`, `GET /scans/:id`, `DELETE /scans/:id`, `DELETE /scans` |
| Learn (list) | `GET /categories`, `GET /articles` |
| Article | `GET /articles/:slug`, `POST /articles/:slug/read` |
| Quizzes (list) | `GET /quizzes` |
| Take quiz / results | `GET /quizzes/:id`, `POST /quizzes/:id/attempts` |
| My progress dashboard | `GET /me/progress`, `GET /me/quiz-attempts`, `GET /me/reports` |
| Admin: dashboard | `GET /admin/stats/overview`, `GET /admin/stats/timeseries` |
| Admin: articles | `/admin/articles*`, `/admin/categories*`, `POST /admin/uploads` |
| Admin: quizzes | `/admin/quizzes*` |
| Admin: detection rules | `/admin/rules*`, `GET /admin/rules/types`, `POST /admin/rules/test`, `/admin/scoring`, `/admin/recommendations` |
| Admin: reports queue | `/admin/reports*`, `/admin/blocklist*` |
| Admin: scans | `GET /admin/scans`, `GET /admin/scans/:id` |
| Admin: users | `/admin/users*` |
| Admin: settings | `/admin/settings` |
| Admin: audit log | `GET /admin/audit-logs` |

---

### Local development

The backend README explains how to run the API locally. A seeded super admin (`admin@example.com` / `ChangeMe123!` by default), 17 default detection rules, 2 categories, 3 articles and 1 quiz are created by `npm run db:seed`, so every screen has data from day one.

### Open items (pending stakeholder decisions, BRD D3)

These may change the contract. The frontend will be told before they do.

- Whether email verification is required before sign-in (currently: not required).
- Whether multi-factor authentication is needed for admin accounts (currently: no).
- Final production domain and hosting.
- Exact data-retention periods (the current defaults are in §11.2).
