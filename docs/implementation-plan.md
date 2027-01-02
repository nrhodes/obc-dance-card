# OBC Dance Card — Implementation Plan (v2, security-focused)

> **Audience.** This document is written to be executed by an implementing model or
> engineer who was not present for the design conversation. It is deliberately
> explicit: every decision that could reasonably go two ways is settled here. Where
> the plan says MUST / MUST NOT, treat it as a hard requirement and do not
> re-litigate it; where it says SHOULD, use judgement but stay within the stated
> intent. If something is genuinely ambiguous, the *Open items* section at the end is
> the only place a choice remains — everything else is decided.
>
> **State of the repo.** Phase 0 (scaffold) already exists at
> `/home/nrhodes/Work/obc_dance_card` — staged in git, not yet committed. It was built
> against an earlier version of this plan. Section 15 lists the exact reconciliation
> edits to make to that scaffold *before* starting Phase 1. Read
> `shared/src/*.ts`, `firebase/firestore.rules`, and `firebase/functions/src/**` first.

---

## 1. Context

Orewa Bridge Club (OBC), New Zealand, publishes a printed booklet each year: a
programme of bridge sessions organised by weekday (Mon/Wed/Fri 1pm; Tue juniors 7pm;
Thu 7pm), each divided into named multi-week **series** (e.g. "Marion Taylor Pairs
(Scr) — Jan 12, 19, 26, Feb 2"), plus Holiday-Bridge one-offs and a member list with
phone numbers. Members hand-write a partner's name on a dotted line against each
session — their **dance card**. A per-weekday Partner Steward helps people find
partners by phone.

This project replaces the paper card with a Firebase backend, a web PWA, and a
native iOS app. Members see the programme, invite each other, see who is playing on a
date, advertise as *Available* / *Looking for Partner*, sign up with a **visitor**
(non-member) partner, and are notified when a partner cancels or an invite arrives.

Members skew elderly (70s–90s). Login and every flow must be minimal-tap,
large-type, and forgiving. Security must be strong *without* adding friction: the
attack surface is small (a private club roster with names, emails, phones) but the
data is personal and the users are a demographic that is heavily targeted by
phishing — so the app must never train them to click links in emails to "log in",
and must never leak the roster.

## 2. Decisions (settled)

| Area | Decision |
|---|---|
| Scope | Scheduling only. No scores/results/standings (stay in NZ Bridge software). |
| Backend | Firebase: Auth (with Identity Platform upgrade for blocking functions), Firestore, Cloud Functions gen2 (TypeScript, **Node 22**), FCM, Hosting, App Check, Cloud Scheduler. Region `australia-southeast1`. |
| Web | React 18 + Vite + TypeScript PWA. Serves desktop and Android. |
| iOS | Native SwiftUI, Firebase iOS SDK. Optional Face ID app-lock. |
| Membership | Closed. Only admin-provisioned members can sign in: the CSV import, or (amended 2026-11-27, Neil's request) an admin adding one member by hand with `addMember`. Both create the Auth user through the same `provisionMember` path. |
| Visitors | A member may pair with a **visitor** (name required; email/phone optional). Visitors have **no account, cannot sign in, ever**. Their contact details are visible only to the sponsoring member and admins. |
| Login | (a) Emailed **6-digit code**, or (b) **email + password** for members who set one. **No magic links.** No self-signup. No password-reset email (forgot password → use the code). |
| Sessions | Persistent (Keychain / browser local). Users stay signed in until sign-out or deactivation. |
| Data writes | **Clients never write Firestore directly**, with exactly one exception (marking own notifications read). Every mutation is a callable Cloud Function that validates, authorises, and writes in a transaction. |
| Pairing model | Sessions are the unit. A "series sign-up" = one invite covering all the series' sessions; on accept it creates a pairing per session atomically. |
| Series partner | Register once as a pair; a one-week **substitute** may be recorded per session (unless series `allowSubstitute=false`). The *remaining* partner arranges and records the sub. |
| Individual series | Members arrange weekly partners themselves; app **warns** (does not block) on a repeat partner within the series. |
| Teams series | A **team captain** creates a team for the series and invites members (or adds visitors). Team size 4–6 (per-series `teamMin`/`teamMax`, defaults 4/6). Members join for the whole series; per-session absences and session-only substitutes are handled by the captain. |
| Matchmaking | *Looking for Partner* = first member to claim is paired immediately (poster notified, can cancel). *Available* = softer; a claim sends a normal invite. On a Teams series the same two statuses read "Looking for a team" / "Available for a team" and only a **captain with space** can claim. |
| Act-on-behalf | **Admins only**; every on-behalf action is audit-logged **and the affected member is notified**. Partner Stewards are ordinary members in v1. |
| Notifications | In-app + push (FCM iOS/web) + email now. SMS adapter interface only (no provider). |
| Programme entry | CSV import (weekdays / series / singles) into a draft; admin publishes. |
| Member data | CSV import from NZ Bridge export (name, email, phone, grade). Re-import syncs; absent members are deactivated, never deleted. |
| Grades | `Open`, `Intermediate`, `Junior`, `Unknown`. Eligibility notes displayed, not enforced. |
| Time zone | All date logic in **`Pacific/Auckland`**. Cloud Functions run in UTC — never call `new Date().toISOString().slice(0,10)` for "today"; use the shared `todayNZ()` helper. |
| Visibility | Active members can see: the published programme, every session roster (names), the noticeboard, and other members' **name, grade, phone, email** (amended 2026-09-05: full contact directory, Neil's sign-off; was booklet-parity phones-only with emails private). **Device tokens remain private** (owner + admin only, `memberPrivate`). **All of this visibility is additionally scoped to the caller's own review cohort** (decided 2026-09-05, §8.1) — see the Cohort row below. |
| Cohort | App-Store-review partition (decided 2026-09-05, §8.1): every `Member`/`Entry`/`Team` carries `cohort: 'club' \| 'review'`. `'review'` is a small set of fake, non-admin accounts (`provision-review-cohort.ts`) an Apple reviewer signs in as (password auth) to exercise the real, shared programme/schedule without ever seeing — or being seen by — a real member's PII, entries, or teams. Enforced both directions by `firestore.rules` (§10) and by a precondition on every cross-member callable (`sendInvite`, `respondToInvite`, `claimLookingForPartner`, `inviteToTeam`, `transferCaptaincy`, a member `setSubstitute`/`addTeamSessionSubstitute`). Programme data (sessions/series/weekdays) is shared across cohorts — no PII, and a reviewer should exercise the real schedule. |

## 3. Rules for the implementer

1. **Follow the phases in order** (§16). Each phase ends with its *Definition of done*
   satisfied, `npm run build && npm run typecheck && npm run lint && npm test` green,
   and the rules tests green. Do not start the next phase with a red build.
2. **Types first.** `shared/` is the single source of truth for document shapes,
   enums, callable contracts, and zod schemas. Functions and web import from it; iOS
   mirrors it by hand (`Codable`). Never define a second copy of a type.
3. **No client writes** except `notifications/{id}.read/readAt`. If you find yourself
   writing a Firestore rule that allows a client `create`/`update`, stop — it belongs
   in a callable.
4. **Every callable** follows the template in §9.1: zod-parse input → `requireMember`
   / `requireAdmin` → resolve acting member → preconditions inside a transaction →
   write → audit (if on-behalf/admin) → notify → return typed result. No exceptions.
5. **Never trust a client-supplied identity.** The acting member is `req.auth.uid`
   unless an admin supplies `onBehalfOfMemberId`.
6. **Invariants in §7 are law.** Every mutation that touches a pairing must leave
   the store in a state that `validatePairingGroup` accepts. Write the test first.
7. **Do not log secrets or PII.** Log ids, action names, counts, and error codes.
   Never log a login code, a token, an email address, or a phone number.
8. **Do not add dependencies casually.** The allowed set is listed per workspace in
   §14. Adding one requires a one-line justification in the PR description.
9. **Do not weaken a security control to make a test pass.** If a rule blocks
   something you think should be allowed, re-read §8 and §10; if still unsure, leave
   it blocked and note it in *Open items*.
10. **Emulator only for tests.** Nothing in the test suites may talk to a real
    Firebase project. The seed script MUST refuse any project id not starting with
    `demo-`.

## 4. Architecture

```
 iOS (SwiftUI) ─┐                                 ┌─ Firestore (rules: read-only for clients)
                ├─ Firebase Auth ── App Check ─────┤
 Web PWA ───────┘        │                         ├─ Cloud Functions gen2 (all writes, all auth logic)
                         │                         │      ├─ callables (§9)
                  blocking fns                     │      ├─ Firestore triggers (notification fan-out)
                  (beforeUserCreated: deny all;    │      └─ scheduled (reminders, integrity sweep, purge)
                   beforeSignIn: must be active)   ├─ FCM (push)
                                                   └─ Email provider (Postmark | SendGrid | Workspace SMTP)
```

- Clients read Firestore directly (real-time listeners) and call functions to change
  anything.
- The Admin SDK inside functions bypasses rules; therefore functions carry the full
  authorisation logic themselves (§9).
- App Check is enforced on callables and Firestore in production (reCAPTCHA
  Enterprise on web, App Attest on iOS; debug tokens in the emulator).

## 5. Domain model (Firestore)

Authoritative TypeScript lives in `shared/src/models.ts`. This section is the spec
the code must match. `Timestamps` = `{ createdAt, updatedAt }` ISO strings.

### 5.1 `members/{memberId}` — public-to-members profile

`memberId` **is the Firebase Auth uid.** Created only by `importMembers` or `addMember`
(amended 2026-11-27), both via `provisionMember`.

```
id, firstName, lastName, phone, email?, grade, role ('member'|'admin'),
cohort ('club'|'review'), active (bool),
lastImportId?, + Timestamps
```

`cohort` (added 2026-09-05, §2 Cohort / §8.1): `'club'` for every real member,
`'review'` only for the fake accounts `provision-review-cohort.ts` creates. Required
on every new write; `backfill-cohort.ts` stamps `'club'` onto every doc that predates
the field. `importMembers`/`provisionMember`'s CSV path can NEVER produce `'review'` —
see `MemberRow.cohort`'s doc comment in `provisionMember.ts`.

`email` (amended 2026-09-05, §2 Visibility): the member's address, denormalised from
`memberPrivate.emailLower` so the members directory can show it without a
`memberPrivate` read. Written by `provisionMember` on every create and update (it's
always the address the row was matched on, so it's kept in sync — and backfills any
member doc created before this field existed). Optional in the type: existing prod
docs lack it until `firebase/scripts/backfill-member-emails.ts` runs against them; the
UI must tolerate absence. No tokens here — device tokens stay on `memberPrivate`
(owner + admin only, §5.2).

### 5.2 `memberPrivate/{memberId}` — owner only from clients (admins via callables)

```
id, emailLower (unique, login identity), notificationPrefs {
  push, email, reminders, matchmakingAlerts, digest ('immediate'|'daily'),
  reminderDaysBefore (int 0..7)
}, devices: [{ token, platform ('ios'|'web'), label?, lastSeenAt }]  (max 10),
hasPassword (bool, maintained by server), lastLoginAt?,
icalToken? (plaintext, §21 B1), icalTokenCreatedAt?, + Timestamps
```

`icalToken`/`icalTokenCreatedAt` (§21 B1): the plaintext iCal subscription
token, when the member has one, so `getIcalFeed` can redisplay the
subscription URL — DEVIATION from that section's sketch ("store hashed
only"), recorded deliberately: rotating on every view would break existing
calendar subscriptions, exactly like Google Calendar's re-displayable
"secret address". This doc is already owner+admin read-only via rules and
written only by callables, so the token's confidentiality is no weaker than
the account's. The server-only `icalTokens/{sha256hex(token)}` doc (§5.10) is
the one the unauthenticated feed endpoint actually consults.

### 5.3 `visitors/{visitorId}` — sponsor + admin only

```
id, displayName (required, 1..80 chars), email? (validated, lowercased), phone?,
createdByMemberId, notes?, courtesyEmails (bool, default false),
lastUsedAt, + Timestamps
```

A visitor belongs to the member who created it. Other members see only
`displayName` via the denormalised copy on entries (§5.6) — never the visitor doc.

### 5.4 `programmes/{year}` and sub-collections

```
programmes/{year}                 id ("2027"), year, status ('draft'|'published'),
                                  importedAt?, publishedAt?, + Timestamps
  weekdays/{weekday}              id, weekday, label, startTime, seatedByTime,
                                  partnerStewardMemberId?, notes?, + Timestamps
  series/{seriesId}               id, weekday, name, scoring ('Scr'|'Hcp'),
                                  format ('Pairs'|'Teams'|'Individual'),
                                  bestOf {n,m}|null, allowSubstitute, eligibilityNote?,
                                  generalNote?, order, sessionIds: string[],
                                  teamMin (int, Teams only, default 4), teamMax (int, default 6), + Timestamps
  sessions/{sessionId}            id, date (ISO, NZ local), weekday, seriesId|null,
                                  kind ('series'|'holidayBridge'|'noBridge'),
                                  title, partnerRequired, bookable (bool),
                                  seriesName?, scoring?, format?, + Timestamps
```

`sessionId` is deterministic: `${year}-${date}-${weekday}` for singles and
`${seriesId}-${date}` for series sessions. `partnerRequired` is `true` for Pairs and Individual series sessions (members arrange a partner; Individual just rotates), `false` for Teams sessions (entered via a team) and `noBridge`, and per the CSV for `holidayBridge`. `bookable` = `kind !== 'noBridge' && date >= todayNZ()` is *not* stored — it is computed; the stored field is only `kind`.
(Remove `bookable` from the stored shape; keep `partnerRequired`.)

### 5.5 Partner references

```ts
type PartnerRef =
  | { kind: 'member'; memberId: string; displayName: string }
  | { kind: 'visitor'; visitorId: string; displayName: string };
```

`displayName` is denormalised at write time so rosters render without a lookup and
without exposing the visitor document.

### 5.6 `entries/{sessionId}_{memberId}` — one member's card line for one session

The document id is **deterministic**: there can only ever be one entry per member
per session, by construction. Re-signing-up after a cancel updates the same doc.

```
id, sessionId, date, weekday, seriesId|null, memberId,
cohort ('club'|'review'),           // denormalised from memberId's Member.cohort, stamped server-side (§8.1)
status: 'confirmed' | 'looking_for_partner' | 'available' | 'unavailable' | 'substituted' | 'cancelled',
partner: PartnerRef | null,
pairingId: string | null,            // shared by all entries of one pairing (null for team entries)
teamId: string | null,               // set for every entry that belongs to a team (Teams series)
teamSessionOnly: boolean,            // true for a session-only team substitute added by the captain
substitute: PartnerRef | null,       // on the *covered* member's entry: who stands in
partnerSubstitute: PartnerRef | null,// on the *remaining* member's entry: who their partner sent
isSubstituteFor: string | null,      // on a member-substitute's own entry: memberId they cover
note?, createdBy, onBehalfBy?, + Timestamps
```

Status meanings:
- `confirmed` — paired (with a member or a visitor), or a member of a team (`teamId` set, `partner = null`).
- `looking_for_partner` — public, first-claim-wins.
- `available` — public, claim sends an invite.
- `unavailable` — solo, like `looking_for_partner`/`available` (I6); never shown on the
  noticeboard, never alerted on. "Don't offer me / don't ask me for this session" — not
  a booking, but it still occupies the member's slot for every "is this member free"
  precondition (§21 B2).
- `substituted` — this member is paired but is being covered this session.
- `cancelled` — withdrawn. Kept for history; treated as absent.

### 5.7 `invites/{inviteId}`

```
id, scope ('session'|'series'|'team'), sessionIds: string[] (1..N), seriesId|null,
teamId|null (scope 'team' only), fromMemberId (the captain for team invites), toMemberId, status ('pending'|'accepted'|'declined'|'cancelled'|'expired'),
message? (≤200 chars), expiresAt (ISO; 7 days or the first session's date, whichever is earlier),
respondedAt?, createdBy, onBehalfBy?, + Timestamps
```

### 5.8 `notifications/{notificationId}`

```
id, memberId, type, title, body, data: Record<string,string>,
channelsSent: ('inapp'|'push'|'email'|'sms')[], read, readAt?, + Timestamps
```

### 5.9 `teams/{teamId}` — one team, for one Teams-format series

```
id, year, seriesId, name (default "<Captain surname> team"), captainMemberId,
cohort ('club'|'review'),           // denormalised from the captain's Member.cohort, stamped at creation (§8.1)
members: Array<{ ref: PartnerRef; joinedAt }>   // includes the captain; members or visitors
status ('forming'|'active'|'disbanded'),
+ Timestamps
```

`teamId` is deterministic: `${seriesId}-${captainMemberId}` at creation (a captain has
at most one team per series). Readable by all active members (roster parity: the
booklet would list team members); writable only by callables.

### 5.10 Server-only collections (rules deny all client access)

```
auditLog/{id}      at, actorMemberId, action, targetMemberId?, entityRef?, before?, after?, detail?
emailCodes/{id}    emailLower-keyed doc id (sha256 of email): codeHmac, expiresAt, attempts, consumedAt?
rateLimits/{key}   windowStart, count      (key = `${bucket}:${sha256(subject)}`)
imports/{importId} kind, actorMemberId, startedAt, finishedAt?, report
icalTokens/{hash}  sha256hex(token)-keyed doc id: memberId, createdAt (§21 B1 — O(1) feed lookup, at most one per member)
```

## 6. Time and dates

- Store dates as `YYYY-MM-DD` strings meaning *NZ local calendar date*.
- `shared/src/time.ts` exports `todayNZ(now = new Date())`, `isPastNZ(date)`,
  `sessionCutoff(date, startTime)` (the instant after which a session is locked:
  its start time in `Pacific/Auckland`). Implement with `Intl.DateTimeFormat`
  (`timeZone: 'Pacific/Auckland'`) — no date library needed.
- A session is **locked** once `now >= sessionCutoff`. Locked sessions reject every
  member mutation. Admins may override with `force: true` (audited).

## 7. Invariants (must hold after every transaction; tested directly)

Let `G(pairingId)` = all non-cancelled entries with that `pairingId`.

- **I1 Uniqueness.** At most one entry doc per (session, member) — guaranteed by the
  deterministic id. A member has at most one non-cancelled entry per session.
- **I2 Member–member mirror.** If entry `S_A` is `confirmed` with
  `partner = {member B}`, then `S_B` exists, is `confirmed` or `substituted`, has
  `partner = {member A}`, and both share `pairingId`.
- **I3 Visitor pairing is one-sided.** If `S_A.partner.kind === 'visitor'` then
  `pairingId` is set, and no other entry shares that `pairingId`.
- **I4 Substitution shapes.** For a pairing (A,B) on session S where B is covered by X:
  `S_B.status = 'substituted'`, `S_B.substitute = X`, `S_A.partnerSubstitute = X`;
  if X is a member, `S_X` exists with `status='confirmed'`, `partner={member A}`,
  `isSubstituteFor = B`, same `pairingId`. No other substitution fields are set
  anywhere in `G`.
- **I5 No orphan fields.** `substitute`, `partnerSubstitute`, `isSubstituteFor` are
  null unless I4 applies. `partner` and `pairingId` are null on solo statuses.
- **I6 Solo statuses are solo.** `looking_for_partner` / `available` entries have
  `partner = null`, `pairingId = null`.
- **I7 Locked sessions are immutable** to members (§6).
- **I9 Team consistency.** For every team `T` with status `active`/`forming` and every
  session `S` in `T.seriesId`: every member-kind ref in `T.members` has an entry
  `S_M` with `teamId = T.id`, `teamSessionOnly = false`, and status `confirmed` **or**
  `cancelled` (a cancelled team entry is a one-session absence, §9.3 — the team is
  unchanged); every non-cancelled entry with `teamId = T.id` and
  `teamSessionOnly = false` belongs to a rostered member. Visitor team members have
  no entry — they are listed on the team doc only. Team entries have `partner = null`,
  `pairingId = null`, no substitution fields. A `teamSessionOnly` entry is `confirmed`,
  belongs to a non-rostered member, and exists only for a session where some rostered
  member's entry is `cancelled`. `T.captainMemberId` is in `T.members`; `T.members` has
  no duplicate refs; `|T.members| ≤ series.teamMax`.
- **I8 Visitors never authenticate.** No Auth user may exist whose email matches a
  visitor's email unless that email is also an active member's (the import may
  later promote a visitor — §12.5).
- **I10 Cohort partition (added 2026-09-05, §8.1).** Every non-cancelled entry in one
  `G(pairingId)` shares the same `cohort`. Every non-cancelled entry with `teamId = T.id`
  has `cohort = T.cohort`. (A club member and a review member may never share a pairing
  or a team roster — enforced both by this invariant and, earlier, by a precondition on
  every cross-member callable that would otherwise create one.)

`shared/src/pairing.ts` exports `validatePairingGroup(entries: Entry[]): string[]`
(I1–I6) and `validateTeamGroup(team: Team, series: Series, entries: Entry[]): string[]`
(I9), each returning all violations (empty = valid). Every pairing/team callable
re-validates inside its transaction before commit; the nightly sweep runs both.

## 8. Security design

### 8.1 Threat model

| Asset | Threat | Controls |
|---|---|---|
| Member roster (names, phones) | Unauthenticated read; scraping by ex-member | Rules require active member (checked via `get()` of caller's member doc — no stale claims); deactivation revokes refresh tokens; App Check |
| Device tokens | Read by other members | Kept on `memberPrivate` only; owner-only client read (admins only through audited callables — security review L3, 2026-11-17) |
| Member emails | Scraping by ex-member / non-admin misuse | Amended 2026-09-05 (§2 Visibility, Neil's sign-off): denormalised onto `members` and readable by any active member — same control as name/grade/phone (active-member gating via rules `get()`, revoked on deactivation, App Check). Residual risk: an ex-member who scraped the directory before deactivation retains emails as well as phones; mitigation is unchanged (active-member gating + refresh-token revocation on deactivation), not a new exposure this amendment introduces beyond what already applied to phones. |
| Visitor PII | Read by non-sponsors | `visitors` readable by sponsor + admin only; only `displayName` denormalised onto entries |
| Accounts | Login-code brute force | CSPRNG 6-digit; HMAC-SHA256 with secret pepper; 10-min TTL; 5 attempts then invalidated; single use; new request invalidates old; constant-time compare |
| Accounts | Code-request flooding / email bombing | Rate limits: 3 per email / 15 min; 10 verifies per email / 15 min; per-IP limits kept loose (30 requests, 60 verifies / hour) because the club wifi NATs many members behind one address; the per-IP subject is the proxy-appended `x-forwarded-for` hop, never the client-supplied first entry (amended 2026-11-16, security review M1; `lib/clientIp.ts`); App Check; generic response. **Accepted risk (2026-11-17, security review L1):** because the limits are keyed per *address*, anyone who knows a member's email can keep that member from signing in by spamming `requestLoginCode`/`verifyLoginCode` with it, for as long as they keep spamming (each window is 15 minutes). Accepted as is: the per-IP alternative is weak behind the club's NAT, the harm is a temporary lockout of one member (password sign-in is unaffected), and the member can still be helped by an admin. Revisit if it is ever observed in the wild; the refinement on file is to count verify failures against the code document only (already capped at 5 per code) so a fresh code always restores access. |
| Accounts | Enumeration | Uniform response + timing for known/unknown emails; Firebase "email enumeration protection" ON |
| Accounts | Self-signup / visitor signs in | `beforeUserCreated` rejects all client creations; `beforeSignIn` requires `members/{uid}.active === true`; visitors have no Auth user |
| Accounts | Password attacks | Firebase password policy (min 8, require 1 letter+1 number); Firebase's built-in sign-in throttling; no reset-email flow exposed |
| Accounts | Phishing conditioning | Emails never contain login links. Code emails say "type this code in the app; we will never ask you to click a link to sign in." |
| Cards | IDOR — acting as another member | Acting member always from `req.auth.uid`; on-behalf requires admin + audit + notify target |
| Cards | Split/mismatched pairings | All pairing writes in one transaction; `validatePairingGroup` before commit; nightly sweep + repair with audit |
| Cards | Tampering with past sessions | Lock at session start (I7) |
| Teams | Non-captain edits roster; captain adds someone without consent | Only `captainMemberId` may invite/remove/disband (checked in-transaction); members join only by accepting a team invite; anyone may leave their own team; captaincy transfer requires the new captain's acceptance |
| Privilege | Self-promotion to admin | `role` only via `setMemberRole` (admin); rules deny all client writes to `members`; last-admin guard |
| Functions | Malformed / oversized input | zod schema on every callable; CSV ≤ 1 MB, ≤ 2 000 rows, cell ≤ 500 chars; message fields length-capped |
| Functions | Cost abuse / DoS | App Check enforced; `maxInstances: 5`; `timeoutSeconds: 60`; rate limits; budget alert NZ$5 |
| Email | HTML injection via names | All interpolated values HTML-escaped; text/plain alternative always sent |
| Email | Spam via visitor emails | Visitor courtesy emails opt-in per visitor, only on confirm/cancel, from a no-reply address, include sponsor name, max 20 visitors per member per season |
| Secrets | Leakage | `defineSecret()` for pepper + provider keys; `.env` gitignored; `.env.example` has no values; CI secret scan (gitleaks) |
| Supply chain | Vulnerable deps | `package-lock.json` committed; `npm ci`; `npm audit --omit=dev --audit-level=high` in CI; Dependabot weekly |
| Web | XSS | React default escaping; **no** `dangerouslySetInnerHTML`; CSP (§14.1) |
| Web | Clickjacking / MITM | `X-Frame-Options: DENY`, HSTS, HTTPS only (Firebase Hosting) |
| Shared devices | Roster left visible | Web: no Firestore offline persistence by default; "Sign out" prominent; optional auto-lock after 30 days idle. iOS: optional Face ID app lock |
| Logs | PII in logs | Structured logger wrapper that only accepts ids/enums/numbers |
| Backups | Data loss | Firestore scheduled daily backups, 30-day retention (ops) |
| Privacy law (NZ Privacy Act 2020) | Unlawful retention | Purpose statement in-app; `eraseMember` + `deleteVisitor`; auto-purge visitors unused 18 months; audit log retained 2 years |
| iCal feed | Token theft / scraping / enumeration | 256-bit CSPRNG token, sha256-keyed server-only lookup, owner-readable plaintext (deliberate, §21 B1), uniform 404, per-token + per-IP rate limits, inactive member kills feed, rotate/remove self-service, feed carries only the member's own schedule with display names |
| App Store reviewer access (decided 2026-09-05, §2 Cohort) | A reviewer sees real member PII / real entries / real teams, or a real member sees the fake reviewer accounts / their entries | Review cohort partition, both directions: `Member`/`Entry`/`Team.cohort`, `firestore.rules` scope every non-owner/non-admin read to `resource.data.cohort == callerCohort()` (§10), every cross-member callable (`sendInvite`, `respondToInvite`, `claimLookingForPartner`, `inviteToTeam`, `transferCaptaincy`, member substitutes) additionally checks cohort match server-side, review accounts are provisioned only by `provision-review-cohort.ts` (never by CSV import), are never admins, and are deactivatable in one command (`--deactivate`) outside a review window |

### 8.2 Authentication flows

**Provisioning (admin):** `importMembers` → for each new row: `auth.createUser({ email, emailVerified: true, disabled: false })` → uid → write `members/{uid}` + `memberPrivate/{uid}`. Existing rows: update names/phone/grade; if email changed, `auth.updateUser(uid, { email })`. Absent rows: `active=false`, `auth.updateUser(uid, { disabled: true })`, `auth.revokeRefreshTokens(uid)`.

**Code sign-in:**
1. Client calls `requestLoginCode({ email })`.
2. Function: normalise; rate-limit (email, IP); look up `auth.getUserByEmail`
   *and* `members/{uid}.active`. **Regardless of outcome**, do equal work and
   sleep-to-uniform, then return `{ ok: true }` (amended 2026-11-16, security
   review M2: the unknown/inactive path performs the email provider's connection
   handshake — `EmailProvider.warm()` — so it costs what a real send costs, and
   the floor is 1 200 ms, `LOGIN_CODE_UNIFORM_RESPONSE_MS`, not the original
   ~400 ms which sat below a relay round-trip). If known+active: generate
   `crypto.randomInt(0, 1_000_000)` zero-padded; store `emailCodes/{sha256(email)}` =
   `{ codeHmac: HMAC(pepper, email + ':' + code), expiresAt: now+10m, attempts: 0 }`
   (overwriting any prior); send email (text + HTML) containing the code only.
3. Client calls `verifyLoginCode({ email, code })`.
4. Function: rate-limit; load doc; if missing/expired/consumed → generic failure;
   `attempts++` (write before compare); if `attempts > 5` → delete doc, generic
   failure; `timingSafeEqual(HMAC(...), stored)`; on match → mark `consumedAt`,
   `auth.createCustomToken(uid)`, update `memberPrivate.lastLoginAt`, return
   `{ token }`.
5. Client `signInWithCustomToken(token)`. Persistence: default local.

**Password:** Client `signInWithEmailAndPassword`. To *set* a password
(amended 2026-09-05, audit M1 — supersedes the original client-side
`updatePassword`/`requires-recent-login` design, whose re-auth *navigation*
confused members): the client calls the server-side `setPassword` callable,
which requires the session's `auth_time` to be within the last **10 minutes**
(server-enforced; 10 not 5 so a member who just signed in is never re-prompted).
On a stale session it rejects with `failed-precondition` +
`details.reason = 'recent-login-required'`; the Profile UI then — without ever
leaving the password section, and keeping the typed password — requests a login
code to the member's own email, takes the 6 digits inline, signs in with the
custom token (refreshing `auth_time`), and retries automatically. `setPassword`
also sets `memberPrivate.hasPassword = true` and sends a `security`
notification. Remove password: `removePassword()` callable
uses Admin SDK `updateUser(uid, { password: <random 64 bytes> })`? — **No.** Firebase
cannot unset a password; instead the callable rotates it to an unknowable random
value and sets `hasPassword=false`. Document this in the UI as "Remove password".

**Blocking functions** (Identity Platform):
- `beforeUserCreated`: `throw new HttpsError('permission-denied')` unconditionally.
  (Admin SDK creations do not trigger blocking functions.)
- `beforeSignIn`: read `members/{uid}`; if missing or `active !== true` → throw.

**Deactivation / role change:** write doc → `revokeRefreshTokens(uid)` → the next
token refresh fails `beforeSignIn`. Existing ID tokens live ≤ 1 h; rules re-check
`active` via `get()` on every request, so access ends immediately for Firestore
reads and callables (both read the member doc).

### 8.3 Callable hardening checklist (apply to every function)

- `onCall({ enforceAppCheck: true, consumeAppCheckToken: false, region, maxInstances, timeoutSeconds: 60, memory: '256MiB' }, handler)`. (App Check enforcement is toggled by an env flag so the emulator works without it; production sets it true.)
- Input parsed with the zod schema from `shared/src/schemas.ts`; on failure throw `invalid-argument` with the zod issue path only (no echo of values).
- `requireMember(req)` reads `members/{uid}` inside the function (not claims).
- Rate-limit helper `assertRateLimit(bucket, subject, limit, windowSec)` backed by `rateLimits` with a transaction.
- All reads-then-writes inside `db.runTransaction`. Re-read every document you assert on *inside* the transaction.
- Return only fields the caller is entitled to see (never a `memberPrivate` or `visitors` doc for someone else).
- Errors: use `HttpsError` codes `unauthenticated | permission-denied | invalid-argument | failed-precondition | not-found | resource-exhausted`; messages are safe for display and reveal nothing about other members.

## 9. Callable functions (the complete API)

All in `firebase/functions/src/`. Names are the deployed callable names.

### 9.1 Template

```ts
export const sendInvite = onCall(opts, async (req) => {
  const input = SendInviteInput.parse(req.data);                 // 1 zod
  const caller = await requireMember(req);                       // 2 auth
  const actor = await resolveActingMember(caller, input.onBehalfOfMemberId); // 3
  const result = await db.runTransaction(async (tx) => {         // 4 preconditions + writes
    ... re-read, assert, write ...
  });
  if (actor.onBehalfBy) await audit(...);                        // 5
  await notify(...);                                             // 6 (outside tx)
  return result;                                                 // 7 typed
});
```

### 9.2 Catalogue

| Name | Who | Input (zod) | Preconditions | Effects | Audit | Notify |
|---|---|---|---|---|---|---|
| `requestLoginCode` | anyone (App Check) | `{email}` | rate limits | writes `emailCodes`; sends code email | — | — |
| `verifyLoginCode` | anyone (App Check) | `{email, code:/^\d{6}$/}` | see §8.2 | consumes code; returns custom token | — | — |
| `markPasswordSet` | member | `{}` | — | `memberPrivate.hasPassword=true` | — | — |
| `removePassword` | member | `{}` | — | rotate to random; `hasPassword=false`; revoke tokens | — | email "password removed" |
| `updateMyContact` | member | `{phone?}` | — | `members/{uid}.phone` | — | — |
| `updateMyPrefs` | member | `NotificationPrefs` | — | `memberPrivate.notificationPrefs` | — | — |
| `registerDevice` / `unregisterDevice` | member | `{token, platform, label?}` | ≤10 devices | `memberPrivate.devices` | — | — |
| `importMembers` | admin | `{csv, dryRun?, allowMassDeactivation?}` | size limits; refuses to deactivate more than max(5, 20% of active) without opt-in | §8.2 provisioning; `imports/{id}` | `member_import` | — |
| `addMember` (amended 2026-11-27) | admin | `{firstName, lastName, email, phone?, grade}` (strict — no role, no cohort) | email not already a member's, active or inactive (inactive → use `reactivateMember`) | same `provisionMember` path as an import row (Auth user + `members` + `memberPrivate`, always `'club'`/`'member'`); visitor promotion §12.5. A later CSV import still deactivates anyone absent from its file | `member_added` | — |
| `updateMember` (amended 2026-11-27) | admin | `{memberId, patch: {firstName?, lastName?, email?, phone?, grade?}}` (strict — role/active have their own callables) | member exists, not erased; new email not another member's | merges changed fields; email change updates Auth user first, then `memberPrivate.emailLower` + `members.email` in one transaction (Auth rolled back if that fails); a rename rewrites the denormalised `displayName` on entries and team rosters | `member_updated` (changed field names only, never values) | target, on email change only: `security` |
| `setMemberRole` | admin | `{memberId, role}` | not last admin | role; revoke tokens | `role_changed` | target: "you are now an admin" |
| `deactivateMember` / `reactivateMember` | admin | `{memberId}` | — | active flag; Auth disabled; revoke; cancel future entries (cascade §9.3) | `member_deactivated` | partners of cancelled sessions |
| `eraseMember` | admin | `{memberId, confirmName}` | inactive ≥ 30 days | scrub PII (names → "Former member", phone/email removed, visitors owned → deleted), keep entries anonymised | `member_erased` | — |
| `importProgramme` | admin | `{year, weekdaysCsv, seriesCsv, singlesCsv, dryRun?}` | programme not published or `replace:true` | writes draft docs; deterministic ids | `programme_import` | — |
| `publishProgramme` | admin | `{year}` | draft exists | status=published | `programme_publish` | broadcast "2027 programme is out" |
| `updateSeries` / `updateSession` | admin | partial docs | published allowed | edits; if a session is removed, cascade-cancel its entries | `programme_edit` | affected members |
| `updateWeekday` (§21, closed 2026-09-05) | admin | `{year, weekday, label?, startTime?, seatedByTime?, partnerStewardMemberId?: Id\|null, notes?: string\|null}` | programme + weekday doc exist; steward, if a string, is an ACTIVE member | merges provided fields (`null` clears steward/notes); published allowed; `startTime` changes when this weekday's sessions lock (`sessionCutoff`) — no cascade | `programme_edit` | — |
| `sendInvite` | member | `{scope, sessionId? \| seriesId?, toMemberId, message?, onBehalfOfMemberId?}` | to ≠ from; to active; sessions bookable & unlocked; neither has active entry on any target session; no duplicate pending invite; rate 30/day | creates invite | if on-behalf | to: `invite_received` |
| `respondToInvite` | member (the invitee) | `{inviteId, accept, onBehalfOfMemberId?}` | pending, unexpired; on accept: all sessions still free for both | accept: pairings for every session (I2); decline: status | if on-behalf | from: `invite_accepted`/`declined` |
| `cancelInvite` | member (the sender) | `{inviteId}` | pending | status=cancelled | if on-behalf | to: `invite_cancelled` |
| `setSoloStatus` | member | `{sessionId, status: lfp\|available\|unavailable, note?}` | bookable, unlocked, no *booked* entry (an existing solo status upserts freely) | upsert entry (I6) | if on-behalf | matchmaking alert (opt-in members) for `lfp` |
| `setBulkSoloStatus` (§21 B2) | member | `{status: available\|unavailable\|clear, filter: {weekdays[], fromDate?, toDate?}, onBehalfOfMemberId?}` | expands to ≤200 bookable, unlocked, non-`noBridge` sessions across every published year | booked entries skipped (reported); solo/cancelled/absent entries upserted (`clear`→`cancelled`) | if on-behalf | — (self); on-behalf: target notified |
| `claimLookingForPartner` | member | `{sessionId, posterMemberId}` | poster's entry is `lfp`; claimer free | pairing (I2), poster's note cleared | if on-behalf | poster: `claimed` |
| `signUpWithVisitor` | member | `{scope, sessionId?\|seriesId?, visitorId}` | visitor owned by actor; sessions free & unlocked | one entry per session, `partner={visitor}` (I3) | if on-behalf | visitor courtesy email if opted in |
| `createVisitor` / `updateVisitor` / `deleteVisitor` | member | `{displayName, email?, phone?, courtesyEmails?}` | ≤20 visitors/member/season; delete only if no future entries | visitor doc | — | — |
| `setSubstitute` | member (the *remaining* partner or the covered partner) | `{entryId, substitute: {kind, memberId\|visitorId}}` | series.allowSubstitute; unlocked; sub free (if member) | I4 shape | if on-behalf | sub (if member), other partner |
| `clearSubstitute` | member | `{entryId}` | I4 present | revert to I2 shape | if on-behalf | sub, other partner |
| `cancelEntry` | member | `{entryId, onBehalfOfMemberId?}` | unlocked; entry active | §9.3 cascade | if on-behalf | partner: `partner_cancelled`; team: captain `team_member_absent` |
| `createTeam` | member (becomes captain) | `{seriesId, name?}` | series.format='Teams'; no existing team for this captain in series; captain free on all sessions | team doc (`forming`), captain entries for all sessions (I9) | if on-behalf | — |
| `inviteToTeam` | captain | `{teamId, toMemberId, message?}` | team not full; invitee active, not already in a team for this series, free on all sessions; no duplicate pending | invite `scope:'team'` | if on-behalf | to: `team_invite_received` |
| `addVisitorToTeam` / `removeVisitorFromTeam` | captain | `{teamId, visitorId}` | visitor owned by captain; team not full | team.members (no entries for visitors) | if on-behalf | — |
| `respondToInvite` (team scope) | invitee | as above | pending; still free on all sessions; team not full | accept: add to `team.members`, create entries for all sessions; team → `active` once `≥ teamMin` | if on-behalf | captain: `team_member_joined`/`declined` |
| `leaveTeam` | member (self) | `{teamId}` | not captain (captain must transfer or disband) | remove from members; cancel own future entries | if on-behalf | captain: `team_member_left` |
| `removeFromTeam` | captain | `{teamId, ref}` | ref ≠ captain | remove; cancel their future entries | if on-behalf | removed member: `team_removed` |
| `transferCaptaincy` | captain | `{teamId, toMemberId}` | target in team | creates a `team` invite of kind transfer; on accept sets `captainMemberId` | if on-behalf | both |
| `disbandTeam` | captain | `{teamId}` | unlocked sessions remain | status `disbanded`; cancel all future team entries | if on-behalf | all members: `team_disbanded` |
| `addTeamSessionSubstitute` / `clearTeamSessionSubstitute` | captain | `{teamId, sessionId, ref}` | some team member's entry for S is cancelled; sub free | `teamSessionOnly` entry (member) or note on team (visitor) | if on-behalf | sub (if member) |
| `claimLookingForPartner` (Teams series) | captain | `{sessionId, posterMemberId}` | poster `lfp`; caller captains a team in this series with space; poster free on all series sessions | add poster to team for the whole series (I9) | if on-behalf | poster: `claimed` |
| `markNotificationsRead` | member | `{ids[]}` | own | read=true | — | Retained for older iOS builds; since 2026-11-17 the web and iOS clients write `read`/`readAt` directly (the §2 exception, rules-enforced) so the tap is instant instead of paying a cold start. |
| `getIcalFeed` (§21 B1) | member | `{onBehalfOfMemberId?}` | — | reads only, never creates | if on-behalf | if on-behalf: `on_behalf_action` |
| `createIcalFeed` (§21 B1) | member | `{onBehalfOfMemberId?}` | no existing token | mints token; writes `memberPrivate` + `icalTokens` in one transaction | if on-behalf | `security`; if on-behalf also: `on_behalf_action` |
| `rotateIcalFeed` (§21 B1) | member | `{onBehalfOfMemberId?}` | token exists | new token; old `icalTokens` doc deleted, new one written, `memberPrivate` updated, in one transaction | if on-behalf | `security`; if on-behalf also: `on_behalf_action` |
| `removeIcalFeed` (§21 B1) | member | `{onBehalfOfMemberId?}` | — (idempotent if none) | deletes `icalTokens` doc + `memberPrivate` fields | if on-behalf | `security`; if on-behalf also: `on_behalf_action` |
| `broadcast` | admin | `{title, body, weekdays?}` | — | notification per member | `broadcast_sent` | all |
| `runPairingSweep` | admin | `{repair?: boolean}` | — | same as scheduled sweep | `pairing_repair` | — |
| `ping` | anyone | — | — | health | — | — |

HTTP (not a callable — plan §21 B1's one deliberate exception to "clients only read Firestore / everything else is a callable"):
- `icalFeed` — `GET /ical/{token}.ics` (`onRequest`, no App Check, unauthenticated). `text/calendar` feed of the token's member's own schedule, authorised by the URL token instead of Firebase Auth. See §21 B1 for the full design.

Scheduled (Cloud Scheduler, `Pacific/Auckland`):
- `sendSessionReminders` 08:00 daily — for each member with `reminders=true`, sessions at `today + reminderDaysBefore`.
- `verifyPairingConsistency` 03:00 daily — runs `validatePairingGroup` over all pairings and `validateTeamGroup` over all non-disbanded teams with sessions `date >= todayNZ()`; logs violations; if `REPAIR_ENABLED`, repairs deterministically (prefer the state the audit log last recorded; otherwise cancel both sides and notify) and writes `pairing_repair` audit rows.
- `purgeExpired` 03:30 daily — `emailCodes` past expiry, `rateLimits` older than 1 day, invites past `expiresAt` → `expired` (+ notify sender), visitors unused 18 months with no future entries.

Firestore trigger:
- `onNotificationCreated` — fan-out to push (FCM multicast to `devices`), email (per prefs/digest), sms (adapter no-op). Records `channelsSent`. Retries are idempotent (check `channelsSent` first).

### 9.3 Cancel cascade (exact semantics)

Cancelling `S_A` where `S_A.partner = {member B}`:
1. `S_A.status = 'cancelled'`, clear partner/pairing/substitution fields.
2. `S_B.status = 'looking_for_partner'`, `partner=null`, `pairingId=null`, clear substitution fields.
3. If a member substitute X existed: `S_X.status='cancelled'`, cleared.
4. Notify B (`partner_cancelled`, includes a one-tap "Find a partner" deep link) and X.

Cancelling `S_A` where partner is a visitor: step 1 only; courtesy email to the visitor if opted in.

Cancelling `S_B` where B is `substituted`: B leaves; X becomes A's real partner for this session (`S_A.partner = X`, `S_X.partner = A`, `isSubstituteFor=null`, all substitution fields cleared). If X was a visitor: `S_A.partner = {visitor X}`.

Cancelling `S_X` (a member sub): revert to I2 shape (`clearSubstitute`) and notify A and B.

Cancelling `S_A` where `S_A.teamId` is set (a team member missing one session): only
`S_A` is cancelled; the team is unchanged; notify the captain (`team_member_absent`) with
a one-tap "Add a substitute" link. If A is the captain, the same applies (the captain
role is per series, not per session). A `teamSessionOnly` entry for the same session
remains valid (I9).

## 10. Firestore security rules (spec)

```
helpers:
  callerDoc()      = get(/databases/$(db)/documents/members/$(request.auth.uid)).data
  isActiveMember() = request.auth != null && callerDoc().active == true
  isAdmin()        = isActiveMember() && callerDoc().role == 'admin'
  isSelf(id)       = request.auth != null && request.auth.uid == id
  callerCohort()   = callerDoc().cohort                     // added 2026-09-05, §8.1 review-cohort partition
  programmePublished(year) = get(/databases/$(db)/documents/programmes/$(year)).data.status == 'published'

members/{id}             read:  isAdmin() || (isActiveMember() && resource.data.cohort == callerCohort() && (resource.data.active == true || isSelf(id)))
                         write: false
memberPrivate/{id}       read:  isSelf(id) && isActiveMember()        // admins: callables only (L3, 2026-11-17)
                         write: false
visitors/{id}            read:  isAdmin() || (isActiveMember() && resource.data.createdByMemberId == request.auth.uid)
                         write: false
programmes/{year}        read:  isAdmin() || (isActiveMember() && resource.data.status == 'published')
                         write: false
programmes/{year}/{sub}/{id}
                         read:  isAdmin() || (isActiveMember() && programmePublished(year))
                         write: false
entries/{id}             read:  isAdmin() || (isActiveMember() && (resource.data.memberId == request.auth.uid || resource.data.cohort == callerCohort()))
                         write: false          // roster visibility, cohort-scoped (§8.1); visitor shows displayName only;
                                                // the ownership disjunct keeps a plain memberId==uid "my entries" query
                                                // provable without a cohort filter (see the query-provability note below)
teams/{id}               read:  isAdmin() || (isActiveMember() && resource.data.cohort == callerCohort())
                         write: false
invites/{id}             read:  isAdmin() || (isActiveMember() && request.auth.uid in [resource.data.fromMemberId, resource.data.toMemberId])
                         write: false          // invites are already participant-scoped by uid; no cohort field needed
notifications/{id}       read:  isActiveMember() && resource.data.memberId == request.auth.uid
                         update: same as read && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['read','readAt'])
                                 && request.resource.data.read is bool
                         create, delete: false
auditLog, emailCodes, rateLimits, imports: read/write false   (admins read auditLog through a callable `listAuditLog` with paging — keeps the rules surface minimal)
/{document=**}           read/write false
```

Rules tests (`firebase/functions/rules-test/`) MUST cover every row above with at
least: unauthenticated, inactive member, active member (self), active member (other),
admin. One test file per collection. For `members`/`entries`/`teams`, also cover the
full cohort matrix (club reads club ✓, review reads review ✓, club cannot read review
✗, review cannot read club ✗, admin reads both ✓) **including query-level tests**, not
just `get()`: Firestore requires a security rule to be provable from a `list`/query's
own `where()` clauses, without inspecting results first — an unfiltered
`members`/`entries`/`teams` query from a non-admin must fail outright (not silently
return a filtered set), while the same query with `where('cohort', '==', ownCohort)`
succeeds, and a `where('memberId', '==', uid)` "my entries" query succeeds with **no**
cohort filter at all (the `entries` rule's ownership disjunct). Every web query against
these three collections was audited for this (see `MembersDirectoryProvider`,
`TeamsProvider`, `SessionScreen`'s roster query, `HomeScreen`'s by-id teams query — each
now waits for the caller's own `member.cohort` and adds the filter; admin screens and
`useMyEntries` were left alone, per the reasoning above).

Note the `get()` costs: one document read per request for the caller doc (cached
within a single rules evaluation) and one for the programme status on programme
sub-collection reads. Acceptable at club scale; it removes the custom-claims sync
problem entirely.

## 11. Notifications

`notify(memberId, type, { title, body, data })` (functions/src/notifications/notify.ts):
1. Load `memberPrivate` prefs. Always create the `notifications` doc (in-app).
2. The Firestore trigger fans out: push if `prefs.push` and devices exist; email if
   `prefs.email` (immediately, or queued for the daily digest at 17:00 NZ).
3. Failed FCM tokens (`registration-token-not-registered`) are removed from
   `devices`.

Email adapter interface `EmailProvider { send(msg: { to, subject, text, html }) }` with
implementations: `console` (emulator), `postmark`, `sendgrid`, `smtp` (Workspace).
Selected by `EMAIL_PROVIDER`. Templates in `functions/src/email/templates/*.ts`
using a tiny `esc()` helper; every template has a text body. SMS: `SmsProvider`
interface with a `noop` implementation only.

Notification types: `invite_received, invite_accepted, invite_declined,
invite_cancelled, invite_expired, claimed, partner_cancelled, substitute_arranged,
substitute_cleared, matchmaking_alert, session_reminder, on_behalf_action,
team_invite_received, team_member_joined, team_member_declined, team_member_left,
team_member_absent, team_removed, team_captaincy_offered, team_captaincy_transferred,
team_disbanded, broadcast, security` (password set/removed, new device).

## 12. Visitor partners (feature spec)

12.1 **Create.** From the invite/sign-up screen: "Playing with someone who isn't a
member?" → form: name (required), email (optional), phone (optional), "Send them a
confirmation email" (off by default, only enabled if email given). Saved via
`createVisitor`. The member's previous visitors are listed for reuse.

12.2 **Sign up.** `signUpWithVisitor` for one session or a whole series. Creates one
entry per session with `partner = {kind:'visitor', visitorId, displayName}` and a
fresh `pairingId` per session. Conflict on any session → whole call fails with the
list of conflicting dates.

12.3 **Visibility.** Roster and other members' views show "Jane Doe & Bob Visitor
(visitor)". Only the sponsor and admins can open the visitor's details. The visitor
document is never returned to other members by any callable.

12.4 **Contact.** Visitors never receive anything except (opt-in) courtesy emails on
confirmation and cancellation, plain and link-free: "You are down to play with
<sponsor> at Orewa Bridge Club on <date> (<series>). Contact <sponsor> on <phone> if
anything changes." No unsubscribe mechanism is needed because there is no ongoing
sending; but each email states who entered their details and how to ask for removal
(club email address).

12.5 **Promotion.** If a later `importMembers` contains an email equal to a visitor's
email, the import: creates the member as normal, and for every visitor doc with that
email, rewrites future entries' `partner` to `{kind:'member', memberId}` — but does
**not** create mirror entries (the new member never accepted). Instead it notifies
the sponsor: "Bob is now a member — re-invite them so it appears on their card." Then
it deletes the visitor doc. This keeps I2 honest. (Simpler alternative — leave the
visitor pairing as-is — is acceptable if this proves fiddly; note the choice in the
PR.)

12.6 **Limits.** ≤ 20 visitors per member per programme year. Visitor `displayName`
must not collide with an active member's full name (warn, not block).

12.7 **Substitutes** may be visitors (`setSubstitute` with `kind:'visitor'`).

12.8 **A visitor partner cannot be substituted.** Substitution is modelled only for
member–member pairings (I4). If a visitor cannot come, the member cancels the entry
and re-pairs (with a member, another visitor, or the noticeboard). The UI offers
"Change partner" on visitor pairings, which is cancel + sign-up in one step.

## 12A. Teams (feature spec)

12A.1 **Model.** A Teams-format series is entered by teams, not pairs. One team per
captain per series. Team = 4–6 refs (members or the captain's visitors). Members join
for the **whole series**; entries exist per session per member (I9) so the card, roster,
reminders and cancellations work exactly as for pairs.

12A.2 **Captain flow.** On a Teams series: "Start a team" → `createTeam` (captain is
member #1) → "Invite" picker (members) or "Add a visitor" → invites go out
(`scope:'team'`). Team shows `forming` until `teamMin` reached, then `active`; UI warns
the captain if still `forming` 2 days before the first session. Captain can remove
members, transfer captaincy (needs acceptance), or disband.

12A.3 **Member flow.** Invite appears in the same inbox as pair invites, labelled
"Team invite from <captain>". Accept = joined for every session in the series;
conflicts are listed and the accept fails atomically. A member can leave at any time
(future sessions cancelled, captain notified). Missing one session = cancel that
session's entry as usual; the captain is told and can add a session-only substitute.

12A.4 **Noticeboard.** `setSoloStatus` on a Teams session posts "Looking for a team"
/ "Available for a team" and applies to the series. Only a captain whose team has
space may claim; claim = `claimLookingForPartner` which adds the poster for all
sessions. Available = the captain sends a team invite.

12A.5 **Visitors in teams.** Visitor team members appear on the team doc only (no
entries); they are covered by the same 20-per-season cap and privacy rules; courtesy
emails, if opted in, are sent on join and on disband.

12A.6 **Pairs within a team** (who partners whom on the night) are **not** tracked in
v1 — the club sorts that at the table.

12A.7 **Limits/edge cases.** `teamMax` enforced (default 6, series CSV may set
`teamMin`/`teamMax` columns — add them to `series.csv`, optional). A member may be in
only one team per series. Deactivation/erasure removes the member from teams (and
transfers captaincy to the earliest-joined remaining member, notifying them, or
disbands if none). Team docs for a published programme that is later replaced with
`replace:true` are disbanded with notification.

## 13. CSV imports

Unchanged from v1 in format (see `docs/csv-formats.md`, templates in
`shared/templates/`). Additional requirements:

- Parse with `papaparse` (`header: true, skipEmptyLines: true`), reject files > 1 MB
  or > 2 000 rows, reject unknown/missing headers with a clear message before
  processing any row.
- Run entirely as a dry run first (validate every row), then write in batches of
  ≤ 400 inside a single logical import; record the report to `imports/{id}`.
- `series.csv` gains optional `teamMin`, `teamMax` columns (integers; ignored unless
  `format=Teams`; defaults 4 and 6). Update `shared/templates/series.csv` and
  `docs/csv-formats.md`.
- `importMembers` and `addMember` (amended 2026-11-27) are the only paths that create
  Auth users, both through `provisionMember`. A hand-added or hand-edited member gets
  no special treatment from a later import: it still matches by email and still
  deactivates anyone absent from its file. Emails are normalised;
  duplicates within the file are an error. A member is protected from
  deactivation if their email appears *anywhere* in the file, even on a row that
  failed validation. Deactivating more than max(5, 20% of active members) in one
  run requires `allowMassDeactivation: true` (guards against uploading the wrong
  file). Admins are never deactivated by import.
- `importProgramme` on an already-published year requires `replace: true`
  and refuses if any session that would be removed has non-cancelled entries.

## 14. Clients

### 14.1 Web (`web/`)

- React 18, Vite, TypeScript strict, React Router, Firebase JS SDK (modular),
  `vite-plugin-pwa` (Workbox: precache app shell only; **never** cache Firestore
  or function responses), zod (from shared).
- Allowed additional deps: `@tanstack/react-query` (optional), `clsx`. Nothing else
  without justification.
- Hosting headers in `firebase.json` (amended 2026-11-16, security review L5:
  `connect-src` pins the two project function hosts instead of `*.cloudfunctions.net` /
  `*.run.app`, drops the unused `firebaseio.com` entries, and adds
  `Cross-Origin-Opener-Policy: same-origin`; HSTS `preload` deliberately not set —
  it would bind any future custom club domain and all its subdomains):
  `Content-Security-Policy: default-src 'self'; script-src 'self' https://www.gstatic.com https://www.google.com https://www.recaptcha.net; connect-src 'self' https://*.googleapis.com https://australia-southeast1-obc-dance-card.cloudfunctions.net https://australia-southeast1-obc-dance-card-dev.cloudfunctions.net https://www.google.com; frame-src https://www.google.com https://recaptcha.google.com; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`,
  `Strict-Transport-Security: max-age=31536000; includeSubDomains`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- Auth persistence: local (default). No manual token storage. Firestore offline
  persistence **off** by default (shared devices); opt-in toggle later if wanted.
- Accessibility: base font 18px, min tap target 48px, WCAG AA contrast, visible
  focus, no time-limited interactions except the login code (10 min, shown).
- Screens (member): Sign in → My Card → Programme → Session ("who's playing") →
  Team (create/manage/join; visible from a Teams series) → Noticeboard → Invites →
  Notifications → Profile (contact, password, devices, visitors, sign out). Admin (web only): Imports, Programme editor, Members, On-behalf,
  Broadcast, Audit log.
- All admin routes are also guarded server-side; the UI check is cosmetic.

### 14.2 iOS (`ios/`)

- SwiftUI, iOS 17+, Firebase iOS SDK via SwiftPM: Auth, Firestore, Functions,
  Messaging, AppCheck (App Attest, DeviceCheck fallback).
- Keychain persistence (SDK default). Optional Face ID / Touch ID app lock via
  `LAContext` with passcode fallback; default off; toggle in Profile.
- `GoogleService-Info.plist` is **committed** (amended 2026-09-04): it holds the same public values as `web/.env.production` — project id, sender id, app id, API key — and the web already commits those. Nothing in it authorises anything; App Check and rules do. A fresh checkout targets the real project by default, as the web does; the emulator is an opt-in scheme.
- Mirror `shared` types as `Codable` structs in `ios/Shared/Models.swift` with a
  comment pointing to the TS source of truth; keep enum raw values identical.
- Parity with web member screens; no admin screens.
- Universal links are **not** used for auth. Notification deep links carry only ids.

## 15. Repository state and reconciliation of the existing scaffold

Current layout (Phase 0, staged):

```
package.json (workspaces: shared, web, firebase/functions)   eslint.config.js   .prettierrc.json
.github/workflows/ci.yml                                     LICENSE  README.md  .gitignore
shared/{package.json, tsconfig.json, tsconfig.build.json, src/{primitives,enums,models,csv,api,paths,validate,index}.ts, src/validate.test.ts, templates/*.csv}
firebase/{firebase.json, .firebaserc.example, firestore.rules, firestore.indexes.json}
firebase/functions/{package.json, tsconfig.json, vitest*.config.ts, .env.example, src/index.ts, src/lib/{admin,context}.ts, src/index.test.ts, rules-test/{harness,members.rules.test,entries.rules.test}.ts}
firebase/seed/README.md      docs/{data-model,csv-formats,ops-runbook,manual-test-script}.md
```

**Reconciliation edits (do these first, as "Phase 0.5", then commit):**

1. **Runtime → Node 22.** `firebase/firebase.json` `"runtime": "nodejs22"`;
   `firebase/functions/package.json` `"engines": {"node": "22"}`; CI `node-version: 22`;
   add `.mise.toml` at repo root: `[tools]\nnode = "22"\njava = "temurin-21"`.
2. **`shared/src/enums.ts`:** `ENTRY_STATUSES` → `confirmed | looking_for_partner |
   available | substituted | cancelled` (drop `pending_partner`). Add
   `PARTNER_KINDS = ['member','visitor']`, `INVITE_SCOPES = ['session','series']`,
   extend `NOTIFICATION_TYPES` and `AUDIT_ACTIONS` per §11 / §9.2.
3. **`shared/src/models.ts`:** split `Member` → `Member` (public) + `MemberPrivate`;
   add `Visitor`, `PartnerRef`, `Team`; rewrite `Entry` per §5.6 (incl. `teamId`,
   `teamSessionOnly`); `Invite` per §5.7 (scope `team`, `teamId`); `Series` gains
   `teamMin`/`teamMax`; add `RateLimit`, `ImportRecord`; remove `bookable`.
4. **`shared/src/validate.ts`:** replace `pairingMismatchReason` with
   `validatePairingGroup` (I1–I6) and `validateTeamGroup` (I9) in a new
   `shared/src/pairing.ts`;
   add `shared/src/time.ts` (§6). Add `shared/src/schemas.ts` with zod schemas for
   every callable input (§9.2) and for CSV rows. Add `zod` to `shared` deps.
5. **`shared/src/api.ts`:** regenerate contracts from §9.2 (types derive from the zod
   schemas via `z.infer`).
6. **`firebase/firestore.rules`:** rewrite to §10 (read-only, `get()`-based, no client
   entry writes). Delete the `isSelfSolo*` helpers.
7. **`firebase/firestore.indexes.json`:** add `entries(pairingId)`, `entries(teamId, date)`,
   `teams(seriesId, status)`, `teams(captainMemberId)`,
   `entries(memberId, status)`, `visitors(createdByMemberId, lastUsedAt desc)`,
   `invites(status, expiresAt)`, `sessions(date)`; keep existing.
8. **`firebase/functions/src/lib/context.ts`:** keep; ensure `requireMember` reads
   `members/{uid}` (it does) and add `requireAdmin` last-admin helper later.
   Add `lib/rateLimit.ts`, `lib/audit.ts`, `lib/logger.ts` (PII-safe), `lib/secrets.ts`
   (`defineSecret('LOGIN_CODE_PEPPER')`, email keys).
9. **Rules tests:** rewrite `entries.rules.test.ts` to assert **all** client writes
   fail; add `memberPrivate`, `visitors`, `teams`, `programmes` (draft vs published),
   `invites`, `notifications` suites.
10. **`docs/data-model.md`** and **`README.md`:** update to this plan; copy this plan
    to `docs/implementation-plan.md` (already done alongside this file).
11. **CI:** add `npm audit --omit=dev --audit-level=high` and a gitleaks step; use
    `npm ci`.
12. **Commit** Phase 0 + 0.5 as one commit: "Scaffold: monorepo, shared model, rules, functions skeleton".

## 16. Build phases and definition of done

| Phase | Scope | Definition of done |
|---|---|---|
| **0.5 Reconcile** | §15 | Build/lint/typecheck/tests green; rules tests green in emulator; committed. |
| **1 Members & auth** | `importMembers`, blocking functions, `requestLoginCode`/`verifyLoginCode`, password set/remove, `updateMyContact/Prefs`, `registerDevice`, rate limiter, email adapter (`console` + one real provider), seed script (demo-only guard), web: sign-in, profile, admin members import | Unit tests: code lifecycle (CSPRNG, HMAC, TTL, attempts, single-use, uniform response), rate limits, import (add/update/deactivate/dup/oversize), blocking fn deny. Manual: §17 steps 1–2. |
| **2 Programme** | `importProgramme`, `publishProgramme`, web programme browser + session page (read-only), iOS project + sign-in + programme browser | Tests: import dry-run/validation/ids; draft invisible to members (rules test); published visible. iOS builds and signs in against the emulator. |
| **3 Card core** | `sendInvite` (session+series), `respondToInvite`, `cancelInvite`, `cancelEntry` cascade, `setSoloStatus`, `claimLookingForPartner`, roster + My Card + invites (web + iOS) | **Invariant tests** for every mutation path (I1–I7) incl. series accept with conflicts, double-accept race (two transactions), locked session refusal. |
| **4 Visitors & substitutes** | `createVisitor/update/delete`, `signUpWithVisitor`, `setSubstitute/clearSubstitute`, individual-series repeat warning, promotion on import (§12.5) | Invariant tests I3, I4 all shapes (member sub, visitor sub, cancel by each of A/B/X); visitor visibility rules tests; 20-visitor cap. |
| **4b Teams** | `createTeam`, `inviteToTeam`, team-scope `respondToInvite`, `addVisitorToTeam/remove`, `leaveTeam`, `removeFromTeam`, `transferCaptaincy`, `disbandTeam`, team session substitutes, Teams-series noticeboard/claim, Team screen (web + iOS) | Invariant tests for I9 across every path (join, leave, remove, disband, transfer, session absence + session-only sub, captain absence, deactivation of a captain); `teamMax` enforced; only captain may mutate (permission tests); conflict-on-accept lists dates. |
| **5 Notifications** | `notify`, trigger fan-out, FCM (iOS + web push), email templates, digest, reminders, `purgeExpired`, notification prefs UI | Tests: fan-out idempotency, dead-token pruning, digest batching, template escaping (name `<script>` renders escaped), reminder day maths in NZ TZ across DST change (late Sept / early Apr). |
| **6 Admin & integrity** | on-behalf across all callables (+ member notification), `setMemberRole` (last-admin guard), `deactivate/reactivate`, `eraseMember`, `updateSeries/Session`, `broadcast`, `listAuditLog`, `verifyPairingConsistency` + `runPairingSweep` + repair, admin web UI | Tests: on-behalf audit + notify for each callable; last-admin guard; erase scrubs PII everywhere incl. visitors and denormalised `displayName`; sweep detects each violation class and repairs deterministically. |
| **7 Hardening & pilot** | App Check enforcement on, CSP verified, Face ID lock, PWA install guide, accessibility pass, TestFlight, backups + budget alert configured, privacy statement page, one-weekday pilot | Security checklist (§18) signed off; Playwright E2E green; pilot exit criteria met. |

## 17. Verification

- **Unit (vitest):** `shared` (pure helpers, `validatePairingGroup`, time helpers,
  zod schemas) and `functions` (each callable via `firebase-functions-test` against
  the emulator; email adapter `console`).
- **Rules (`@firebase/rules-unit-testing`):** full matrix per §10.
- **Invariant suite:** `functions/src/entries/__tests__/invariants.test.ts` builds
  every state in §7 through the public callables and asserts `validatePairingGroup`
  and `validateTeamGroup` are empty after each step and that the sweep finds nothing.
- **Concurrency:** two `respondToInvite`/`claimLookingForPartner` calls racing for
  the same member/session; exactly one succeeds.
- **Web (vitest + RTL; Playwright E2E)** against the emulator: sign in by code →
  browse → invite → accept → both cards match → cancel → partner is LFP → claim →
  visitor sign-up → substitute → admin on-behalf shows in audit log.
- **iOS (XCTest):** view-model tests against the emulator; TestFlight smoke.
- **Manual script:** `docs/manual-test-script.md` (update for visitors + substitutes).
- **Security checks in CI:** `npm audit` (prod deps, high+), gitleaks, rules tests,
  a test asserting `firestore.rules` contains no `allow create|update|delete` other
  than the notifications `update` line (string-level guard against regression).

## 18. Security checklist (gate before pilot)

- [ ] `beforeUserCreated` denies; `beforeSignIn` requires active; verified in emulator with a client-side `createUserWithEmailAndPassword` attempt.
- [ ] Email enumeration protection ON; password policy ON (Firebase console).
- [ ] App Check enforced on callables + Firestore; iOS App Attest; web reCAPTCHA Enterprise; debug tokens only in emulator.
- [ ] Secrets in Secret Manager; none in repo or CI logs (`grep -r` for pepper/keys).
- [ ] Rules: no client writes except notifications.read (automated guard test).
- [ ] `memberPrivate` and `visitors` unreadable by other members (rules tests).
- [ ] Login-code emails contain no links; wording reviewed.
- [ ] Rate limits observed under a scripted 50-request burst.
- [ ] Logs reviewed for PII after running the E2E suite.
- [ ] CSP has no `unsafe-eval`; `'unsafe-inline'` only on styles; report-only run showed no violations.
- [ ] Firestore backups scheduled; restore rehearsed once in the dev project.
- [ ] Budget alert set; `maxInstances` pinned.
- [ ] Privacy statement published in-app; `eraseMember` tested.
- [ ] Deactivated member loses access within one token refresh (tested).

## 19. Ops notes

- Environments: `demo-obc` (emulator only), `obc-dance-card-dev`, `obc-dance-card` (prod, Blaze, budget alert NZ$5).
- First admin: import members, then set one `role: 'admin'` via a one-off Admin-SDK script (`firebase/scripts/make-admin.ts`, requires a service account, never committed) — not via the console by hand, so it is repeatable and audited.
- Email: prefer the Workspace SMTP route ($0) unless deliverability is poor; then Postmark.
- Java (temurin 21) is required locally for the emulator; `.mise.toml` pins it.

## 20. Open items (the only undecided things)

Resolved 2026-08-29 with the club: **Teams** are in scope with a captain-invites model
(§12A); **claim semantics** as specified (§2 Matchmaking); **email provider** = build
`smtp` (Google Workspace) first, Postmark as fallback.

Still open:

1. **Visitor promotion (§12.5)** — full rewrite vs. leave-as-is. Default: implement
   the notify-and-delete approach; fall back if it becomes complex.
2. **Digest time** 17:00 NZ — confirm.
3. **Team defaults** `teamMin=4`, `teamMax=6` — confirm against how the club actually
   runs its Teams events.

## 21. Backlog — requested enhancements (captured 2026-09-04, not yet scheduled)

These are member-experience features Neil requested after the core build. They are
**not** yet implemented and not assigned to a phase. Each entry records the intent and
a sketch of the approach so an implementer can pick it up; treat the sketches as
SHOULD, not settled decisions, and confirm the open questions before building.

### B1. iCal subscription feed

> **Status: implemented 2026-09-04.** Built to the settled security design in
> this section's implementer brief, which superseded the sketch below where
> the two differed. Deviations and settled open questions, for the record:
>
> - **Open question "toggle for unbooked sessions?" settled: no toggle, one
>   merged feed.** `confirmed`/`substituted` entries appear as normal
>   `VEVENT`s; `looking_for_partner`/`available` appear too, but as
>   `STATUS:TENTATIVE` with a "(looking for a partner)"/"(available)" suffix
>   on `SUMMARY` — a calendar client's own UI already renders `TENTATIVE`
>   events distinctly, so this reads as "maybe" without needing a second feed
>   or a per-feed setting. `unavailable`/`cancelled` are never included.
> - **Open question "separate feed per year or combined?" settled: one
>   combined feed** — the query is `entries(memberId, date)` with no year
>   filter (today − 30 days onward), so every published year's sessions
>   appear together automatically as new years publish.
> - **Deviation: the token's plaintext is stored, not hashed-only**, on
>   `memberPrivate.icalToken` (§5.2) — the sketch said "store hashed only".
>   The owner must be able to redisplay their subscription URL (rotating on
>   every view would break existing calendar-app subscriptions, exactly like
>   Google Calendar's re-displayable "secret address"); `memberPrivate` is
>   already owner+admin read-only via rules and written only by callables, so
>   this is no weaker than the account's existing confidentiality. The
>   server-only, sha256-keyed `icalTokens/{hash}` doc (§5.10) is what the
>   unauthenticated feed endpoint actually looks up — an O(1) lookup that
>   never round-trips the plaintext token through a query.
> - Four callables (`getIcalFeed`, `createIcalFeed`, `rotateIcalFeed`,
>   `removeIcalFeed`, §9.2), one `onRequest` HTTP endpoint (`icalFeed`, mounted
>   at `/ical/**` by a Hosting rewrite), a pure RFC 5545 builder
>   (`firebase/functions/src/ical/ics.ts`, unit-tested: escaping, line
>   folding incl. multibyte, a full-calendar snapshot, TENTATIVE mapping), and
>   a Profile "Calendar feed" card (`web/src/screens/CalendarFeedCard.tsx`).
>   See §8.1's new threat-model row for the endpoint's specific controls.

**Intent.** A member can subscribe to their own bridge schedule from Apple Calendar or
Google Calendar, so booked sessions (and optionally sessions they are still looking to
fill) appear alongside the rest of their life. Read-only, auto-refreshing.

**Sketch.**
- An HTTPS Cloud Function (`onRequest`, not callable) that emits `text/calendar`
  (RFC 5545). One `VEVENT` per non-cancelled entry for the member, with `DTSTART`/
  `DTEND` in `Pacific/Auckland` (VTIMEZONE block or UTC with the offset resolved via
  the §6 helpers), `SUMMARY` = series/session title + partner name, `LOCATION` = the
  club, `UID` = the deterministic entry id, `LAST-MODIFIED` from `updatedAt`.
- **Auth without a login.** Calendar clients cannot do App Check or Firebase Auth, so
  the feed is authorised by an unguessable per-member token in the URL
  (`/ical/{feedToken}.ics`). Store a CSPRNG `feedToken` (hashed) in `memberPrivate`;
  expose "Subscribe to my calendar" in Profile that reveals the URL and a "reset link"
  action (rotates the token, invalidating the old URL). Token grants read of that one
  member's schedule only. Rate-limit by token. Document that the URL is a secret.
- Decide scope: confirmed sessions only, or also `looking_for_partner`/`available`
  (probably a toggle). No PII of other members beyond partner display name.
- This is the one deliberate exception to "clients only read Firestore / everything
  else is a callable" — it is an unauthenticated read endpoint, so it must be
  especially careful: token-scoped, no enumeration, minimal data.

**Open.** Both questions below are settled — see the status note above.
~~Include unbooked/available sessions?~~ ~~Separate feed per year or one combined?~~

### B2. Bulk day/weekday availability ("I never play Mondays")

> **Status: backend implemented 2026-09-04.** The sketch below is superseded
> by the settled semantics actually built: `unavailable` blocks exactly like
> `confirmed`/`substituted` for every "is this member free" precondition
> (`entries/lib.ts#isFree` — any non-cancelled entry blocks; no change needed
> there) — it is *not* excluded from blocking the way it is excluded from the
> noticeboard and card display. `sendSessionReminders` skips it. The new
> callable is `setBulkSoloStatus({ status: 'available'|'unavailable'|'clear',
> filter: { weekdays[], fromDate?, toDate? }, onBehalfOfMemberId? })` —
> deliberately no raw `sessionIds[]`/`year` variant, since the weekday/date
> filter is the whole feature. It expands the filter across every *published*
> programme year (there is no cross-year index, so this iterates years),
> capped at 200 matching sessions (`failed-precondition` above that — narrow
> the range). A booked entry (`confirmed`/`substituted`, including a Teams
> member's roster entry) is skipped and reported, never overwritten; a solo
> entry (`looking_for_partner`/`available`/`unavailable`), `cancelled`, or
> absent entry is freely upserted (`clear` → `cancelled`; entries are never
> deleted). This is a **one-time bulk action** the member re-runs as needed —
> no standing "never Mondays" rule that auto-applies to a newly published
> year (Neil's call, §21 "Open" below). See
> `firebase/functions/src/entries/bulkSoloStatus.ts`.
>
> **Status: web UI implemented 2026-09-04**, alongside B4 (they share one
> screen). "Set availability…" lives on the new `/calendar` screen (B4 below)
> as a button opening a dialog: status radios (Available/Unavailable/Clear,
> each with a one-line explanation), Mon-Fri weekday checkboxes, native
> `<input type=date>` from/to (default today → end of the newest loaded
> year), and a live client-side preview (`web/src/lib/bulkAvailability.ts`,
> pure and unit-tested) mirroring the server's weekday/date-range/bookable
> filtering — deliberately not the lock check or 200-cap, which the plan
> settles the server owns; the preview says "about N". Confirm calls
> `setBulkSoloStatus` and shows `updated`/`skipped` in plain English. The
> session page (`SessionScreen`) also grew a same-callable single-session "I'm
> unavailable" action next to "I'm available"/"I'm looking for a partner", and
> `deriveSessionActions` (`web/src/lib/sessionActions.ts`) got a dedicated
> `unavailable` state — it previously fell through to the `confirmed` branch
> and would have mis-rendered a solo `unavailable` marker as a real booking.

**Intent.** Select many sessions at once and set a solo status across all of them —
e.g. mark every Monday as unavailable for the season, or mark a run of dates
available in one action.

**Sketch.**
- Introduce an explicit **`unavailable`** solo status (today §5.6 has
  `looking_for_partner` / `available` but no "do not offer me"). Add it to
  `ENTRY_STATUSES`, the validators (still a solo status under I6), rules, and UI.
  `unavailable` = "don't show me on the noticeboard, don't send me matchmaking alerts
  for this session"; it is not a booking.
- New callable `setBulkSoloStatus({ sessionIds[] | filter, status })` where `filter`
  can be `{ weekday, fromDate?, toDate?, year? }`. Server expands the filter to the
  concrete bookable, unlocked session ids, skips any session where the member already
  has a non-cancelled *booked* entry (never silently overwrite a real pairing —
  return those as skipped), and upserts entries transactionally in batches (§13 batch
  limits). Cap the number of sessions per call.
- UI: on the Programme / month view, a "Set availability…" mode with weekday and date
  filters, a preview of how many sessions will change and which are skipped, then
  confirm. Must be reversible (clear back to no-entry).

**Resolved 2026-09-04.** `unavailable` suppresses reminders (yes). No standing
"never Mondays" rule — this is a one-time bulk action the member re-runs each
year, as leaned above. A standing rule remains a bigger, unscheduled feature if
wanted later.

### B3. Hide past events by default + two-year (this year + next year) horizon

> **Status: implemented 2026-09-04.** `ProgrammeProvider` loads the 3 newest
> published years (per-year subscriptions merged client-side, every item
> year-tagged — `seriesId`/weekday ids collide across years, session ids don't);
> `useProgramme(year)` returns a year slice; ProgrammeScreen hides past
> standalone sessions and fully-past series by default behind a "Show earlier
> sessions" toggle (rendered only when something is hidden). "Show past" reach =
> whatever is loaded (up to 3 published years). Server side needed no changes;
> a test now pins that publishing one year never unpublishes another. Seed
> publishes a second, current-dated year; e2e `programme-horizon.spec.ts` covers
> the merge, the toggle, and cross-year navigation.

**Intent.** (a) Don't show sessions before today by default, with a way to reveal
earlier ones. (b) Show this year's remaining sessions **and** next year's, because the
new programme is published before the current year ends and members book across the
boundary.

**Sketch.**
- **Past hiding is a view concern, not a data change.** Default every list/calendar to
  start at `todayNZ()`; add a "Show past" affordance (a toggle or a "‹ earlier"
  control) that widens the range. Past sessions remain locked (I7) — read-only.
- **Two-year horizon.** The data model already keys programmes by year
  (`programmes/{year}`) and sessions already carry an absolute `date`. The work is to
  make the clients query and merge **multiple published programme years** (current and
  next) into one chronological stream, rather than assuming a single active year.
  - Prefer querying sessions by `date >= todayNZ()` across published years and merging,
    over the plan's throwaway idea of "augmenting this year's programme with next
    year's" — keep programmes as separate year documents (cleaner import/publish,
    §13's `replace:true` still works per year) and merge in the read layer.
  - Confirm `importProgramme`/`publishProgramme` and the CSV flow already allow a
    future year's draft to exist and be published while the current year is still
    active (they should — year is a parameter — but verify and add a test).
  - Reminders, iCal (B1), and the overview (B4) all consume the same merged,
    from-today stream.

**Open.** How far back should "Show past" reach — whole current year, or all history?

### B4. Calendar overview: month view, list mode, year heat-map

> **Status: implemented 2026-09-04.** New `/calendar` screen ("Calendar" in
> the member nav, My Card left untouched), sharing `useProgramme()` (B3) and a
> new `useMyEntries()` hook extracted from `HomeScreen` so both screens read
> one live `entries` subscription. Pure view-model in `web/src/lib/overview.ts`
> (heavily unit-tested): a six-way day taxonomy — `none` (no bookable session,
> or the day is past — always muted), `booked` (every session that day
> booked), `partly` (some but not all), `seeking` (not booked, but a
> looking_for_partner/available entry that day), `unavailable` (every session
> that day covered by an `unavailable` entry — partial coverage reads as
> `open` instead, per the settled rule below), `open` (a bookable session
> with no active relationship — the state the year view exists to surface).
> Three modes behind a weekday-tabs-style segmented control: **List**
> (default, next 14 days, "Show more", days with nothing omitted), **Month**
> (Mon-Fri grid only — the programme never runs weekends — prev/next bounded
> by the loaded years, today outlined), **Year** (a picker over loaded years,
> 12 compact month blocks, a legend). Every status is colour *and* a letter
> glyph (never colour alone, WCAG 1.4.1); Year-view day cells are deliberately
> smaller than the app's usual 48px tap target (12 months of Mon-Fri cells
> would not otherwise fit on a phone) — a documented, conscious exception for
> this one dense "spot the pattern" view, not the Month/List views. Clicking a
> single-session day cell opens that session; a multi-session cell (or any
> Year-view cell) jumps to List anchored at that date. See
> `web/src/screens/CalendarScreen.tsx`, `web/src/lib/overview.ts`,
> `web/src/entries/useMyEntries.ts`; e2e in `web/e2e/calendar.spec.ts`.
>
> Loose ends fixed along the way: `web/src/screens/InvitesScreen.tsx` had an
> un-year-qualified `series.find` (a latent bug from B3's `seriesId`
> collision-across-years risk, since fixed by deriving the year from the
> invite's own session dates).

**Intent.** See the schedule at a glance, not one day at a time. Specifically: the next
~two weeks; a month grid; a list mode as an alternative to the grid; and a whole-year
overview colour-coded per day so a member can spot dates they are *available for but
have not booked*.

**Sketch.**
- A new **Overview** screen (member) with three modes sharing one from-today, two-year
  (B3) data source:
  1. **Agenda/list** — chronological list of upcoming sessions with the member's status
     per session (booked-with-whom / looking / available / unavailable / nothing).
     Default to the next two weeks with "show more".
  2. **Month grid** — a calendar month; each day cell shows its session(s) and the
     member's status, with prev/next month.
  3. **Year heat-map** — 12 compact month blocks; each day colour-coded by the member's
     relationship to that day's sessions. Suggested legend: **booked**, **partially
     booked** (some sessions that day booked, some not), **open** (a session exists the
     member could book but hasn't), **unavailable**, **no session / past**. The point
     is to make "open" days pop so members fill gaps.
- All derived client-side from the entries + sessions the member can already read; no
  new write path. Colours must meet WCAG AA and not rely on hue alone (§14.1
  accessibility) — pair colour with an icon/label, important for an elderly user base.

**Open.** Exact status→colour taxonomy; whether "open" should exclude sessions whose
series the member is ineligible for (grade notes are advisory, §2, so probably show
them but flag).

### B5. Admin: sign-up counts per event

**Intent.** In admin mode, see how many pairs (and teams) have signed up for each
session/series, to gauge turnout and chase low numbers.

**Sketch.**
- Admin Programme view gains a count per session: **pairs** = non-cancelled member
  entries that are `confirmed` with a partner, counted as pairs (member–member counted
  once per pairing via `pairingId`; member–visitor counted as one pair), plus a
  separate **teams** count (distinct `active`/`forming` `teamId`s with sessions that
  day) and a **solo/looking** count.
- Also surface a per-series roll-up. Prefer computing via a callable
  (`getSignupCounts({ year, weekday? | seriesId? })`) that aggregates server-side and
  returns only counts (no rosters beyond what admins can already see), rather than
  pulling every entry to the client. Consider a denormalised counter on the session
  doc updated by the entry-mutation callables if live counts on the member-facing
  session page are wanted later; start with on-demand aggregation.

**Open.** Live (denormalised counters) vs. on-demand aggregation — start on-demand.

> **Status: implemented 2026-09-04.** Deviated from the sketch above: no
> `getSignupCounts` callable was added, and no functions/rules/index changed.
> `ProgrammeEditor` already subscribed to the whole selected year's `entries`
> (a date-range query on the top-level collection) to compute the bare
> non-cancelled count it fed `SessionEditDialog`'s `activeEntryCount` — so a
> callable would have added a round trip and a second source of truth for
> data the client already has. B5 is a pure client-side aggregation
> (`web/src/lib/signupCounts.ts`: `sessionSignupCounts`,
> `formatSignupSummary`, `seriesSignupRange`) over that same subscription —
> counts are live, updating as entries change, with no polling or extra
> reads. Also added a "One-off sessions" card (standalone `seriesId == null`
> sessions, sorted by date) to the editor, since Holiday Bridge/other
> standalone sessions had no row anywhere in the admin editor before this —
> a real gap, not scoped by the original sketch but a natural extension of
> the same per-session aggregation. `noBridge` sessions show "—" (they take
> no sign-ups) rather than "No sign-ups yet".

### B6. Push: move from FCM registration tokens to Firebase Installation IDs (captured 2026-09-05)

**Intent.** Firebase Messaging (iOS SDK 12.18) has deprecated every
registration-token API (`token()`, `deleteToken()`, `fcmToken`, the per-sender
variants) in favour of registering the *app instance* with FCM by its Firebase
Installation ID (FID): `register(completion:)` / `unregister(completion:)`, opted
in with `FirebaseMessagingInstallationIdEnabled = YES` in `Info.plist`. Once that
flag is on, the token APIs fail outright, so this is a switch, not a gradual
migration.

**Why not now.** Push is token-addressed end to end (§11, §14.2): the server
sends by token (`registerDevice { token, platform, label }` →
`memberPrivate.devices[].token` → Admin SDK `send`/`sendEach` to tokens), and
the web client registers tokens too. Switching iOS alone would leave the
server unable to address it. Until the Admin SDK and the web SDK can target
FIDs on the same footing, iOS deliberately keeps the deprecated calls
(`ios/OBCDanceCard/App/PushManager.swift`) and the two build warnings stay
visible rather than being papered over.

**Sketch (when picked up).**
- `devices[]` gains `fid?: string` alongside `token`; `registerDevice` accepts
  either; the sender prefers `fid` where the Admin SDK supports it and falls
  back to `token`.
- iOS: set the plist flag, replace `token()`/`deleteToken()` with
  `register()`/`unregister()`, adopt `messaging(_:didReceiveRegistration:)` /
  `messaging(_:didUnregister:)`; the stored-token / sign-out semantics are
  unchanged.
- Web follows whenever `firebase/messaging` offers the equivalent; until then
  it stays on tokens and the server handles both.
- No change to what a push carries (ids only, §14.2) or to the permission
  rules (the iOS dialog only from a member's own tap: the first-launch soft
  ask or Profile — see `docs/web-push.md`).
### B7. Admin weekday editing (partner steward mid-year handover)

**Intent.** `programmes/{year}/weekdays/{weekday}` (label, times, single
`partnerStewardMemberId`, notes — §5.4) was only writable via the CSV
programme import's `stewardEmail` column, so changing a steward mid-year
("Joan handed Mondays to Bill") required a full re-import.

> **Status: implemented 2026-09-05.** Added `updateWeekday` (admin-only,
> partial patch; `null` clears steward/notes; preconditions: programme +
> weekday doc exist, and a supplied `partnerStewardMemberId` is an ACTIVE
> member — `failed-precondition` otherwise), the `WeekdayEditDialog` +
> `ProgrammeEditor` "Weekdays" card, and the member-facing steward phone
> garnish on `ProgrammeScreen`. **Single steward confirmed** — no list, per
> the existing `partnerStewardMemberId?: Id` shape. Reuses the `programme_edit`
> audit action (same as `updateSeries`/`updateSession`) rather than adding a
> new one, since all three are admin edits to the same programme tree.
> Editing published programmes is allowed, matching the other two. Changing
> `startTime` changes when that weekday's sessions lock (`sessionCutoff`,
> §6) from the next read onward — no cascade, since the lock instant is
> computed at read time rather than stored.

### B8. App Check: configure the DeviceCheck fallback for iOS (captured 2026-09-05)

**Intent.** `FirebaseService` registers App Attest for Release builds with a
DeviceCheck fallback for devices where App Attest is unavailable (iOS 13 and
earlier, some enterprise-managed devices, App Attest quota exhaustion). App
Attest is configured in the Firebase console; the DeviceCheck side is not, so
a device that falls back is rejected by App Check enforcement and cannot sign
in. Every phone the club is likely to see runs iOS 14+, so this is a
robustness item rather than a launch blocker.

**Console steps (no code change).**
1. Apple Developer portal → Keys → "+" → tick **DeviceCheck** → register,
   download the `.p8` once, note the Key ID (the APNs key cannot be reused;
   DeviceCheck needs its own key).
2. Firebase console → App Check → Apps → the iOS app → providers → enable
   **DeviceCheck**, upload the `.p8`, enter Key ID + Team ID (`9URFEM2LBL`).
3. Verify on a device with App Attest disabled or by temporarily forcing the
   fallback in a Debug build; keep enforcement on throughout.
### B9. App-Store-review cohort partition

**Intent.** Apple review needs demo logins that never see real member PII/entries/teams,
and real members must never see the fake reviewer accounts or their activity. Programme
data (sessions/series/weekdays) stays shared — no PII, and a reviewer should exercise
the real schedule, not a synthetic one.

> **Status: implemented 2026-09-05.** `Member`/`Entry`/`Team.cohort` ('club'|'review'),
> stamped server-side on every write (never client-supplied); `firestore.rules` scope
> `members`/`entries`/`teams` reads to the caller's own cohort (§10) — `entries` keeps
> an ownership disjunct so a member's own-entries query stays provable with no cohort
> filter; every cross-member callable (`sendInvite`, `respondToInvite`,
> `claimLookingForPartner`, `inviteToTeam`, `transferCaptaincy`, a member `setSubstitute`/
> `addTeamSessionSubstitute`) additionally rejects a cross-cohort target with a
> display-safe `failed-precondition` ("That member is not available."), never disclosing
> that cohorts exist. `broadcast` only notifies cohort `'club'`. New invariant I10 (§7):
> a pairing group or team roster may never mix cohorts — checked by
> `validatePairingGroup`/`validateTeamGroup` as belt-and-braces on top of the callable
> preconditions. `firebase/scripts/provision-review-cohort.ts` creates/updates a small,
> fixed set of clearly-fake review members (never admins) with a shared password and a
> `--deactivate` switch for outside review windows; `firebase/scripts/backfill-cohort.ts`
> stamps `cohort:'club'` onto every pre-existing doc (MUST run, with a functions deploy,
> before the rules deploy — see `docs/ops-runbook.md`). The emulator seed additionally
> provisions 2 review members through the identical code path, so both directions are
> covered end to end by `firebase/functions/src/entries/__tests__/cohort.emu.test.ts`,
> the cohort rows added to `members.rules.test.ts`/`entries.rules.test.ts`/
> `teams.rules.test.ts`, and `web/e2e/review-cohort.spec.ts`.

### B10. Calendar: series visibility (Month/Year views) (captured + implemented 2026-09-08, redesigned twice; the third design is on `main` since 2026-09-09 and iOS followed in #69)

**Intent.** In Month/Year, see which sessions belong to the same series at a glance —
"perhaps shading, like alternating light/dark rows in Excel" (Neil) — without touching
the existing member-status day-cell colour, which is machine-validated (plan §21 B4's
palette comment) and must stay untouched.

> **First attempt (shipped 2026-09-08, replaced same day).** A 4px (3px compact) left-edge
> stripe per cell, painted as a `background-image` gradient with a 1px `--color-bg`
> separator against the dark Unavailable status background. Neil's verdict on the real
> 2027 programme: "pretty unreadable — can't tell where one series ends and another
> starts." A per-cell stripe with no visual connection between one week's cell and the
> next simply doesn't read as a *run* — each cell looked like an independent tick mark,
> not part of a group.
>
> **Second attempt (shipped 2026-09-08, replaced 2026-09-09) — continuous rails.** A
> series' consecutive-week run rendered as one unbroken vertical bar bridging the grid's
> row-gap, alternating tint (navy `#1b3a57`/`#3d6d94`) per weekday per year, breaking (gap
> + tint flip) at a series boundary. This read better on the seed's small 2027 fixture, but
> Neil's screenshot review of the real, denser production programme found the same
> underlying complaint again at Year-view scale: with many series packed into a small
> grid, a thin coloured bar next to the cell still doesn't read as "this cell and that cell
> are the same thing" — colour-coded adjacency is a weak grouping cue once there are more
> than a couple of bands in view.
>
> **Status: redesigned 2026-09-09 — series FUSION (grouping by shape, not colour).**
> Consecutive same-series cells in one weekday column are made to look like they were cut
> from ONE tall rounded rectangle: their touching corners square off and a connector spans
> the full cell width across the row-gap between them, continuing the cells' shared border
> unbroken. A run of N weeks reads as one slab containing N day-cells; a one-off
> (`seriesId == null`) stays a free-standing rounded cell, visually distinct by *not* being
> fused to anything. Between different series (or series -> one-off -> series) the normal
> row-gap is untouched — the plain white gap *is* the boundary, same principle as the rail
> version's "break", just with no colour doing any of the grouping work any more. All tint
> machinery (`--series-band-a/b`, `computeSeriesBands`) is deleted outright; run positions
> (`start`/`middle`/`end`/`solo`, `computeSeriesRunPositions`) are unchanged and still
> unit-tested — fusion only needed a place *to* fuse, which that data already gave it.
>
> **Rendering mechanics** (`web/src/screens/CalendarScreen.tsx`'s `DayCell`,
> `web/src/styles.css`). `.month-cell` keeps `position: relative` (needed for the
> connector) but its rail-lane left-padding reservation is gone — cells are symmetric
> `padding: 4px` (`1px` compact) again. Corner squaring is two independent classes read
> straight off `SeriesRunPosition`: `.month-cell-fused-top` (on `middle`/`end` — a fused
> neighbour is above) zeroes the top corner radii, `.month-cell-fused-bottom` (on
> `start`/`middle` — a fused neighbour is below) zeroes the bottom ones; `solo`/`null` get
> neither and keep the default 8px (2px compact) rounding on all four corners. The
> connector (`.month-cell-connector`, rendered only for `start`/`middle`, i.e. exactly the
> cells that carry `-fused-bottom`) is a full-width sibling span — `left: 0; right: 0` so
> its border-box matches `.month-cell`'s own exactly, `bottom: calc(-1 * var(--month-grid-
> row-gap)); height: var(--month-grid-row-gap)` to sit precisely in the row-gap. **Knitting
> two different status colours**: the connector cannot extend either cell's `.day-status-*`
> fill across the gap (a booked week and an open week in the same series have different
> backgrounds), so instead of a background it paints `border-left`/`border-right: 2px solid
> var(--color-border)` (1px compact) with a fully transparent middle — the shared FRAME
> (the two cells' own 2px borders) continues unbroken through the gap while the interior of
> the gap stays plain card/page-coloured, exactly like the space between any two ordinary
> cards. Each cell keeps its own full border on every side, including the fused edges —
> inside a slab those read as subtle internal week-dividers (like row lines inside one
> Excel band), which is desirable, not a bug. `.month-grid`'s `overflow-x: auto` +
> `padding-bottom: 8px` (needed because `overflow-x: auto` forces `overflow-y: auto` too,
> which would otherwise clip a bottom-row connector) is unchanged — same geometry as the
> rail version, still sufficient. **Today-outline**: `.month-cell-today`'s ring uses a
> *negative* `outline-offset` (drawn inset, inside the box), so it was already incapable of
> extending past a cell's own edge into a neighbour — verified unaffected by fusion, no
> change needed, on a `start`/`middle`/`end` cell exactly as on a free-standing one.
>
> **Month key**: unchanged in placement/content (below the grid, above the status Legend,
> one row per series with a session in the displayed month, first-date order, dates —
> "Marion Taylor Pairs — 11, 18, 25 Jan"); the swatch (`.calendar-series-key-swatch`) is
> now a small outlined "mini slab" (a bordered rounded rectangle with a faint internal
> divider line) rather than a coloured bar/pill — purely decorative/mnemonic, since colour
> plays no part in series grouping any more. Year view still gets no key; its cells'
> `aria-label`/`title` carry the series name, unchanged.
>
> **Never colour-alone** (WCAG 1.4.1): unchanged — every day cell's `aria-label`/`title`
> still carries the series name(s) when present, e.g. "Mon 12 Jan 2027 — Booked — Marion
> Taylor Pairs"; fusion's shape cues (squared corners + connector) are supplementary,
> layered on top of that text, never the only signal.
>
> See `web/src/lib/overview.ts` (`computeSeriesRunPositions`, `SeriesRunPosition`,
> `MonthSeriesKeyEntry`, `MonthGrid` — `computeSeriesBands`/`SeriesBand` deleted),
> `web/src/screens/CalendarScreen.tsx` (`DayCell`, `fusionClassName`,
> `hasConnectorBelow`, `MonthSeriesKey`), `web/src/styles.css`
> (`.month-cell-fused-top`/`-bottom`, `.month-cell-connector`, `.calendar-series-key-*` —
> `--series-band-*`/`.month-cell-rail`/`.series-rail-*` deleted); unit tests in
> `overview.test.ts` ("series fusion" describe block: start/middle/end/solo positions,
> continuation across a month boundary, one-off, multi-series-day; the old
> `computeSeriesBands`/alternation/parity tests are gone with the function) and
> `CalendarScreen.test.tsx`; e2e assertions in `web/e2e/calendar.spec.ts` updated from the
> rail classes to the fusion classes, against the seed's fixed 2027 Monday-series sequence
> (Marion Taylor Pairs -> Campbell Cave Pairs). Verified against the real, imported 2026
> programme (not just the seed) at both Year (900px/420px) and Month (420px) viewports
> before this redesign was considered done — see the branch's screenshot capture.
>
> **iOS handoff (updated for fusion — supersedes the rails-first note; iOS never built
> either the stripe or the rail version, so build this directly).**
> `ios/OBCDanceCard/Calendar/CalendarView.swift`'s Month/Year day cells need the fused-slab
> look, not a coloured mark: square the top/bottom corners of a `middle`/`end` cell's top
> and a `start`/`middle` cell's bottom respectively (mirror `computeSeriesRunPositions` for
> the position decision — from a series' *complete* session list, not clipped to the
> displayed month/page, so a run continuing past a boundary stays uncapped there) and draw
> a connecting frame — matching left/right hairlines, transparent middle — across the grid's
> own row spacing between a `start`/`middle` cell and the next week's cell. No colour
> token is needed at all (the old two-tint rail palette is gone). Series names for the
> VoiceOver label and/or an `.accessibilityHint` should come from the year-tagged `series`
> array the iOS programme store already loads, with the same year-qualified lookup
> (`seriesId` collides across years there too). The Month view's series key is optional at
> the Mac session's discretion — the fused shape + accessible label are the load-bearing
> parts; the key is a sighted-user convenience only.

### B11. Partner Steward alerts: notify the steward of every partner request (captured 2026-11-16)

**Intent (Neil).** A Partner Steward should be notified whenever *anybody* posts
"looking for a partner" on a session they are steward of, so they can do the
job without watching the noticeboard.

**Today.** The steward is a label only (`partnerStewardMemberId` on
`programmes/{year}/weekdays/{weekday}`, §5.4; "ordinary members in v1", §2).
The only signal they can get is the member-wide `matchmaking_alert`
(`notifications/matchmaking.ts`), which is opt-in, goes only to members who
are themselves *free* on that session, and skips Individual-format sessions —
so a steward who is already booked that day hears nothing.

**Sketch (not designed yet).** In `setSoloStatus`, after a `looking_for_partner`
post, also notify the steward of the session's weekday regardless of their own
entry for that session. Open points to settle before building:

- **Scope: per weekday — decided by Neil 2026-11-17.** The steward of a
  weekday is notified for every session on that day (each series and each
  one-off), using the existing `partnerStewardMemberId` on
  `programmes/{year}/weekdays/{weekday}`. No per-series steward; no data-model
  change.
- Own notification type (e.g. `steward_alert`) vs reusing `matchmaking_alert`;
  default on for stewards, with a preference to turn it off?
- Skip when the steward is the poster; keep the 24h per-(recipient, session)
  de-dupe; respect the review-cohort partition (§8.1).
- Individual-format sessions: include or not.
- Also notify when the request is withdrawn or filled? (Probably not in v1.)
- Still no extra *permissions* for stewards — this is notification-only.

### B12. Continuous deployment from `main` (GitHub Actions + Workload Identity Federation) — planned 2026-11-17; first deploy from CI 2026-11-17; deploy-on-merge switched on 2026-11-17 (the `production` environment's reviewer click still gates each deploy)

**Intent.** Today nothing deploys automatically: `npm run deploy` runs the
Firebase CLI from whichever laptop someone is sitting at, authenticated as that
person, reading that machine's gitignored `firebase/.firebaserc` and
`functions/.env*`. So (a) what is deployed is "whatever checkout was last
deployed from", not `main`; (b) a red CI does not stop a deploy; (c) the
non-secret production config exists only on one machine (security review
2026-11-16, M3 — a deploy from a fresh checkout shipped App Check off until
the default was flipped); (d) one-off admin scripts need a service-account
key file, which proved un-findable when needed. After B12, a merge to `main`
that passes every CI job *is* the production deploy, with no long-lived
credential anywhere.

**Decisions.**
- **Credential: Workload Identity Federation, no key file.** A deployer
  service account in the project trusts OIDC tokens GitHub issues for this
  repository on `main` (and for the manual dispatch below). The job exchanges
  its token for a ~1 h Google access token via `google-github-actions/auth`.
  Nothing is stored in GitHub secrets. A service-account key as a GitHub
  secret is the fallback only if federation is blocked for an organisational
  reason — and then it is rotated quarterly.
- **Application secrets do not move.** `LOGIN_CODE_PEPPER`, `SMTP_PASS`,
  `EMAIL_PROVIDER_KEY` stay in Secret Manager, bound with `defineSecret`; a
  deploy only confirms they exist. They are set/rotated with
  `firebase functions:secrets:set` from a trusted machine, as now.
- **Non-secret config moves into the repo.** `firebase/functions/
  .env.obc-dance-card` (and `.env.obc-dance-card-dev`) are committed
  (un-ignore those two names; `.env`/`.env.local` stay ignored). Contents:
  `EMAIL_PROVIDER`, `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `WEB_APP_BASE_URL`,
  `CLUB_CONTACT_EMAIL`, `LOGIN_CODE_*`, `TRUSTED_PROXY_HOPS`,
  `ICAL_TRUSTED_PROXY_HOPS`. **`SMTP_USER` becomes a Secret Manager secret**
  (`defineSecret('SMTP_USER')`, bound wherever `SMTP_PASS` is) — it is a
  mailbox address and the repository is public.
- **Trigger: a `deploy` job inside `ci.yml`,** `needs:` all five existing
  jobs, `if: github.event_name == 'push' && github.ref == 'refs/heads/main'`.
  One workflow, one source of truth, and a red job cannot deploy by
  construction. Plus `workflow_dispatch` with inputs `project`
  (`obc-dance-card-dev` | `obc-dance-card`) and `ref` (default `main`) for
  the dev sandbox, rollbacks and re-deploys.
- **GitHub Environment `production`** holds the (non-secret) provider and
  service-account identifiers as environment *variables*, and may carry a
  "required reviewer" protection rule so a deploy waits for Neil's click.
  Start with the rule **on**; relax once trusted.
- **Deploy order inside the job: functions → rules + indexes → hosting.**
  Functions first because they are backward compatible with the old client
  and the old rules; rules second (the cohort rollout in `docs/ops-runbook.md`
  showed rules can depend on fields functions write); hosting last so the new
  client never meets old functions. `npm run deploy` is changed to the same
  order so there is one definition.
- `concurrency: production-deploy` (no cancel-in-progress): two merges in
  quick succession deploy serially, never interleave.

**Deployer service account — least privilege.** `obc-deployer@<project>.iam`
with: `roles/firebase.viewer` (the CLI reads project metadata),
`roles/cloudfunctions.developer`, `roles/iam.serviceAccountUser` **on the
functions runtime account only** (the default compute SA — nothing pins
another), `roles/firebasehosting.admin`, `roles/firebaserules.admin`,
`roles/datastore.indexAdmin`, `roles/secretmanager.viewer` **scoped to the
four secrets** (the CLI checks they exist and that the runtime SA may read
them), `roles/serviceusage.serviceUsageConsumer`. No owner/editor. Verify the
set empirically: add exactly the role each failure names, record the final
list here.

> **Final list, verified by the first successful deploy (2026-11-17, run
> 43961395909, commit `9c7b8ff`).** There is no dev project, so the tuning was
> done on dispatched production deploys. Everything above, plus two the first
> attempts named: `roles/iam.serviceAccountUser` on
> `obc-dance-card@appspot.gserviceaccount.com` as well (the Firebase CLI's
> functions pre-check demands ActAs on the App Engine default account even
> though nothing runs as it), and project-level `roles/cloudscheduler.admin`
> (the four scheduled functions upsert Cloud Scheduler jobs). Also required
> once, outside the deployer's roles: `sts.googleapis.com` enabled, and
> `roles/secretmanager.secretAccessor` on `SMTP_USER` for the functions runtime
> account, granted by hand because the deployer may only *view* secrets — any
> future new secret needs the same manual grant before its first deploy.
>
> **Amendment (2026-11-17, run 43991065586).** The first deploy that
> *created* a public HTTP function (`version`, #126) failed the CLI's
> pre-flight: creating a new HTTPS function requires
> `cloudfunctions.functions.setIamPolicy` (to grant `allUsers` the invoker
> role on it), which `roles/cloudfunctions.developer` lacks. Updating an
> existing function never needs it, which is why every earlier deploy
> passed. Per the procedure above, the deployer gets exactly the role the
> failure names, `roles/cloudfunctions.admin`, which also carries the Cloud
> Run `run.services.setIamPolicy` the gen2 invoker grant actually uses, and
> which supersedes `roles/cloudfunctions.developer` (remove that binding).
> The delta is IAM on functions and Eventarc resources; the account still
> has no project-level IAM, owner or editor.

**Work items (in order).**
1. Security review **H1** lands first — the deploy job `needs:` a green
   `build-test`, which is currently red on the dependency audit.
2. `SMTP_USER` → `defineSecret`; set it in both projects; remove it from the
   env files. (functions + `lib/secrets.ts`; small.)
3. Commit `.env.obc-dance-card` / `.env.obc-dance-card-dev`; narrow the
   `.gitignore` rule; `.env.example` documents the split (secrets vs config).
4. Google side (console or `gcloud`, once per project): Workload Identity
   pool `github` + OIDC provider for `token.actions.githubusercontent.com`
   with attribute condition `assertion.repository == 'nrhodes/obc-dance-card'`;
   deployer SA with the roles above; `roles/iam.workloadIdentityUser` on the SA
   for `principalSet://…/attribute.repository/nrhodes/obc-dance-card`
   (optionally also constrain `attribute.ref` to `refs/heads/main` for prod).
5. `ci.yml` `deploy` job: `permissions: { contents: read, id-token: write }`,
   `environment: production`, `actions/checkout` + `setup-node` 22 + `npm ci`,
   `google-github-actions/auth@<sha>` (federation), `npm run deploy:functions
   && npm run deploy:rules && npm run deploy:hosting` with
   `FIREBASE_PROJECT=<input or obc-dance-card>` and `--non-interactive`;
   every action pinned to a commit SHA (audit L7) and the workflow token kept
   read-only except `id-token`.
6. `firebase/.firebaserc` becomes unnecessary for CI (`--project` is explicit);
   keep it gitignored for local convenience.
7. Runbook: replace "run `npm run deploy` from your laptop" with "merge to
   `main`"; document manual dispatch, rollback (dispatch with the previous
   commit's `ref`; Hosting also keeps release history in the console), and
   how to rotate nothing (there is no key).
8. Dry run: dispatch to `obc-dance-card-dev` from a branch; fix roles; then a
   no-op deploy to prod from `main`; then switch the push trigger on.
   **Done 2026-11-17:** there is no dev project, so the dry runs were five
   dispatched production deploys that day, each verified by the smoke test
   (item 9, including the functions-version check). The push trigger is on;
   the iOS job's emulator steps were widened to run on pushes to `main` too,
   so a merge-triggered deploy is gated exactly as a dispatched one was.
9. **Post-deploy smoke test** (added 2026-11-17 — the CLI exiting 0 only
   means the upload was accepted; it does not prove the site serves or the
   functions bundle starts, e.g. a missing runtime dependency). A final step
   in the `deploy` job, run after hosting, against the project just deployed:
   - *Hosting reachable:* `GET` the site root returns 200 and the expected
     `<title>`.
   - *Right version live:* the web build writes the commit SHA to a static
     `version.json`; the step polls it (short retry loop — Hosting's CDN can
     lag a few seconds) until it equals `github.sha` (or the dispatched `ref`).
   - *Functions loaded:* an unauthenticated request to one cheap callable
     returns the **expected, well-formed rejection** (App Check is enforced by
     default, so a 401/`unauthenticated` JSON error is the pass condition; a
     404, 5xx or timeout is the failure). The probe sends no member data and
     must stay well inside the rate limits (one request per deploy).
   - *On failure:* the job fails (GitHub notifies Neil); **no automatic
     rollback** in v1 — roll back with the manual dispatch + previous `ref`.
   The script lives in the repo (`scripts/post-deploy-smoke.mjs`), takes the
   base URL and expected SHA as arguments, and is exercised against
   `obc-dance-card-dev` in the item-8 dry run before the push trigger goes on.

**Risks and mitigations.**
- *Deploys the wrong thing after a bad merge.* Required checks + the
  `production` environment reviewer rule; rollback is a dispatch with a `ref`.
- *A compromised workflow run.* Its token can only deploy; it cannot read
  secrets' values (viewer only), cannot change IAM, cannot touch other
  projects. Branch protection (admins included, all five checks) bounds what
  reaches `main`.
- *Federation misconfigured too broadly.* The attribute condition pins the
  repository; adding the `ref` condition pins the branch. Test by dispatching
  from a fork/branch and confirming the auth step fails.
- *Functions predeploy needs the workspace build.* `npm ci` at the root plus
  the existing `bundle` script already cover this (CI's `build-test` does the
  same today).
- *First deploy from CI differs from the laptop's.* The committed env files
  make it reproducible; compare the cold-start `app_check_enforced` and
  `email_sent provider=smtp` log lines after the first prod run.

**Out of scope for B12.** Preview channels per PR (Hosting supports them; a
nice follow-up), iOS/TestFlight automation (Apple signing in CI is its own
project), and deploying the emulator seed anywhere (never).

**Estimate.** About a day, plus an hour or two for the item-9 smoke test:
half on the Google-side setup and role tuning against the dev project, half
on the workflow, the `SMTP_USER` move and the runbook.

### B13. Android app — member client with parity to iOS (planned 2026-11-17, not yet implemented)

**Intent.** A native Android client with the same member-only feature set as
the iOS app (plan §14.2): sign in by emailed code or password, My Card,
Calendar (list / month / year, series spine, bulk availability), Programme,
Session (invites, noticeboard, visitors, substitutes, teams), Inbox (invites +
alerts), Profile (contact, preferences, push, app lock, password, visitors,
calendar feed). Admin stays web-only. Nothing in the data model, rules or
callables changes except the one `platform` value noted below.

**Decisions (defaults — override before scheduling).**
- **Stack.** Kotlin, Jetpack Compose + Material 3, single-activity, ViewModels
  exposing Kotlin `Flow`s that wrap Firestore snapshot listeners. Firebase
  Android SDK via the BoM: Auth, Firestore, Functions, Messaging, App Check.
  No analytics SDKs. `minSdk 26` (Android 8, 2017 — covers the oldest
  handsets members are likely to carry), `targetSdk` = current Play
  requirement.
- **Package / identity.** `nz.org.orewabridge.dancecard`, matching the iOS
  bundle id. `google-services.json` is committed — the same public values as
  `web/.env.production` and the iOS plist (add it to
  `.github/secret_scanning.yml`).
- **Shared logic.** Hand-port exactly as iOS did: Kotlin data classes mirror
  `shared/src/models.ts` (enum string values identical, decoding tests like
  `ModelDecodingTests`), one typed wrapper per callable (omit nulls, region
  `australia-southeast1`), and 1:1 ports of the pure logic the web and iOS
  share — `sessionActions`, `card`, `roster`, `overview`, `bulkAvailability`,
  `programmeView`, `time` — with the web test suites ported as JVM tests.
  Kotlin Multiplatform is explicitly *not* used: iOS is already Swift, so
  there is nothing to share with.
- **Auth.** `signInWithCustomToken` after `verifyLoginCode`;
  `signInWithEmailAndPassword`; no magic links; identical generic error copy
  (no enumeration). Session persisted by the SDK. Optional **app lock** via
  `BiometricPrompt` (biometric or device credential), default off, toggle in
  Profile, Firebase session untouched underneath; the lock cover must be
  present in the first frame on resume and the task switcher must not show
  the card (`FLAG_SECURE` while locked — the Android equivalent of the iOS
  snapshot fix).
- **App Check.** Play Integrity in release builds (needs the Play Console app
  and the signing SHA-256 fingerprints registered in Firebase; Play App
  Signing's upload *and* app-signing keys); the debug provider in debug
  builds, with each dev device / emulator's debug token registered in the
  project exactly as for iOS.
- **Push.** FCM via a `FirebaseMessagingService`. Android 13+ needs the
  `POST_NOTIFICATIONS` runtime permission: same soft-ask pattern as iOS
  (explain, one button, "Not now" remembered, Profile as fallback). Messages
  to Android are **data-only** like the web's, and the service builds the
  notification itself on a single "OBC Dance Card" channel, so deep links
  (`sessionId`+`year` → Session, `inviteId` → Inbox) behave identically in
  foreground and background and never depend on the launcher intent. Token
  refresh → `registerDevice { token, platform: "android", label }`;
  `unregisterDevice` on sign-out; the same reconcile-against-server-list
  logic as iOS.
- **Backend change (small, do first).** `platform` gains `'android'`:
  `RegisterDeviceInputSchema`, `DevicePlatform` in `shared/src/enums.ts`, and
  `dispatch.ts`'s `sendGroup` (android tokens in the data-only group with
  `android.priority: "high"`). Rules are unaffected.
- **Dates.** `java.time` with `ZoneId.of("Pacific/Auckland")`, mirroring
  `shared/src/time.ts`; session lock = `sessionCutoff`.
- **Accessibility and theme.** TalkBack content descriptions on every control,
  `sp` text everywhere (test at the largest font scale), 48 dp targets,
  Material dynamic colour **off** — a fixed palette audited for contrast in
  both light and dark from day one (the iOS dark-accent lesson), and the same
  readable weekday-header / status-colour choices as the web.
- **Review cohort.** All roster-style queries are cohort-scoped from the
  start (members, teams, session entries), as iOS now does.
- **Storage hygiene.** `android:allowBackup="false"` (no auto-backup of the
  Firebase session to another device), `usesCleartextTraffic="false"`, no
  WebView, no third-party SDKs beyond Firebase.
- **Distribution.** Google Play Console (one-off fee; decide whether the
  account is the club's or Neil's — the club's, ideally, as for Apple),
  internal testing track (the TestFlight equivalent) → closed testing with
  members → production. Play requires the Data safety form (the counterpart
  of the iOS privacy manifest: name, email, phone, user id; app
  functionality; no tracking) and a privacy-policy URL (`/privacy` on the
  web app).

**Project shape.**
```
android/
  settings.gradle.kts, build.gradle.kts (version catalog; Kotlin, Compose BOM, Firebase BOM)
  app/
    google-services.json                      (committed, public config)
    src/main/java/nz/org/orewabridge/dancecard/
      App/        Application, FirebaseService (App Check, emulator wiring), PushService, Router
      Shared/     Models.kt, Enums.kt, Paths.kt, Api.kt
      Auth/       SignInScreen, EmailCodeFlow, AuthModel, AppLock
      Features/   Card, Calendar, Programme, Session (+ Team panel), Inbox (Invites, Notifications), Profile
      Support/    NZDate.kt, Format.kt, AppError.kt
    src/test/      JVM tests: ported web/iOS suites (sessionActions, card, roster, overview,
                   bulkAvailability, timeline, NZDate, model decoding, deep links)
    src/androidTest/ emulator sign-in smoke test (Firebase emulators at 10.0.2.2), run locally / nightly
```

**Phases (sequential; each ends green).**
1. Backend `platform: 'android'` + docs (half a day).
2. Scaffold: Gradle, Compose, Firebase, App Check debug provider, emulator
   wiring behind a build flavour, sign-in by code and by password against
   the emulator, CI job `android-build-test` (JVM tests only; `ubuntu-latest`
   with Gradle cache). (1–2 days)
3. Models, API wrappers, stores; My Card, Programme, Session with every
   action; the ported pure logic and its tests. (3–4 days)
4. Inbox (invites, notifications, mark-read), Profile (contact, prefs,
   password incl. inline re-auth, visitors, calendar feed), Teams panel. (2–3 days)
5. Calendar (list/month/year, spine, key, bulk availability), push (service,
   soft ask, deep links, reconcile), app lock, dark theme audit. (2 days)
6. Play Console: app record, Play App Signing, fingerprints into Firebase,
   Play Integrity enabled in App Check, Data safety form, internal testing
   build to Neil's phone; security-checklist rows for Android. (1 day)

**Estimate.** Two to two-and-a-half weeks of session time, calibrated against
the iOS app (~9 000 lines of Swift, built and hardened over several sessions)
with the advantage that every logic port and every copy string already has a
tested reference in two languages.

**Risks.**
- *Play Integrity vs. sideloaded or emulator builds.* Debug builds use the
  debug provider; a release APK installed outside Play fails App Check by
  design. Document it, as the iOS debug-token note does.
- *Push permission denial on Android 13+ is permanent from the app's side*
  (same as iOS) — hence the soft ask.
- *Fragmentation.* Test on one small/old phone and one large/new one; rely
  on Compose's font scaling rather than fixed layouts.
- *Play review timing* is usually hours, not days, but the first submission
  of a new developer account can take longer — start the Console setup in
  phase 2, not phase 6.

**Out of scope.** Tablet-specific layouts beyond what Compose adapts for free,
offline persistence (same decision as web/iOS), widgets, Wear OS, and any
admin surface.

### B14. Multiple bridge clubs (multi-tenancy) — designed 2026-11-27, not yet implemented

**Intent (Neil).** Extend the app from Orewa only to several bridge clubs. Most people
belong to one club and should see something very like today. Some belong to more than
one and need an integrated personal calendar. Each club has its own independent
administrators; Neil is additionally a platform ("master") administrator.

**Status.** Design only. Nothing below is built. The sketches are SHOULD; the items
under "Decisions to confirm" (B14.10) are open and must be settled before building. This
supersedes, for a multi-club build, the single-club assumptions in §2 (Membership),
§5, §8.2, §9 and §10.

#### B14.1 Shape of the solution

- **One Firebase project, many clubs.** A person is one Auth user (one email, one
  sign-in) however many clubs they belong to. That is what makes an integrated
  calendar, one notification inbox and one iCal feed possible. A project per club was
  rejected: it would mean a sign-in per club and no merged view.
- **Split "person" from "membership".** Today's `members/{uid}` conflates the two.
  The person keeps the uid and the login email; everything a club knows about them
  moves to a per-club membership doc.
- **Club-owned data nests under the club** (`clubs/{clubId}/…`) rather than staying
  top-level with a `clubId` field. Reasons: rules become path-based ("is the caller a
  member of the club in this path"), so query provability is free and no query needs a
  club filter (contrast the `cohort` audit in §10); session/entry/team ids need no
  change, because they are unique within a club by construction; and one club can be
  exported, suspended or removed as a unit. The rejected alternative (keep top-level
  collections, backfill `clubId` as `backfill-cohort.ts` did for `cohort`) is cheaper
  to migrate, but `members/{uid}` must be restructured either way and single-session
  ids (`sessionIdForSingle`) would collide across clubs.

#### B14.2 Data model

```
clubs/{clubId}                     name, shortName, colour, timezone, status ('active'|'suspended'),
                                   emailFromName, emailReplyTo, + Timestamps
clubs/{clubId}/members/{uid}       today's Member doc, unchanged in shape:
                                   firstName, lastName, phone, email, grade, role, active,
                                   cohort?, lastImportId?, deactivatedAt?, erasedAt?
clubs/{clubId}/programmes/{year}   + weekdays / series / sessions sub-collections, unchanged
clubs/{clubId}/entries/{entryId}   unchanged
clubs/{clubId}/invites/{id}        unchanged
clubs/{clubId}/teams/{teamId}      unchanged
clubs/{clubId}/visitors/{id}       unchanged
clubs/{clubId}/auditLog/{id}       server-only
clubs/{clubId}/imports/{id}        server-only
clubs/{clubId}/integrity/{id}      server-only

users/{uid}                        clubIds: string[] (clubs with an ACTIVE membership), + Timestamps
userPrivate/{uid}                  today's memberPrivate: emailLower, notificationPrefs, devices,
                                   hasPassword, icalToken
notifications/{id}                 unchanged, + clubId? (absent for account-level notices)
platformAdmins/{uid}               server-only; existence = platform admin
platformAuditLog/{id}              server-only; club created/suspended, admin appointed, platform
                                   admin acting inside a club
icalTokens, emailCodes, rateLimits unchanged (per person, not per club)
```

- **`clubId`** is a short, stable, URL-safe slug (`orewa`), chosen at club creation
  and never renamed. `shared/src/paths.ts` builders all gain a leading `clubId`
  argument; that file stays the single place paths are spelled.
- **The membership doc is the club's own record of the person.** Each club keeps its
  own copy of name, phone and grade, so two clubs' CSV imports never fight over one
  record, a member can give different clubs different phone numbers, and
  `importMembers` / `addMember` / `updateMember` / `provisionMember` carry over with
  only a `clubId` added.
- **Email is the join key.** Provisioning an email that already has an Auth user
  attaches a membership to that uid instead of creating a second account. The person
  simply sees a second club appear.
- **`users/{uid}.clubIds`** is a server-maintained index so a client knows which clubs
  to subscribe to. It is a convenience, never an authority: rules and callables always
  check the membership doc itself.
- **Timezone** is a per-club field defaulting to `Pacific/Auckland`. `shared/src/time.ts`
  helpers take the club's zone instead of assuming one.
- **Review cohort (§8.1).** A demo club (`clubId: 'review'`) containing only the fake
  reviewer accounts gives the same isolation as the `cohort` partition, enforced by the
  ordinary club boundary. Recommended: migrate the review accounts into such a club
  and delete `cohort`, its rules disjuncts and its per-callable checks. Until that is
  done, `cohort` stays on the membership doc and keeps working unchanged.

#### B14.3 Roles and administration

| Role | Stored as | Scope |
|---|---|---|
| Member | `clubs/{clubId}/members/{uid}` with `active: true` | That club |
| Club admin | same doc, `role: 'admin'` (today's field, now per club) | Everything an admin can do today, in that club only |
| Platform admin | `platformAdmins/{uid}` exists | Create / suspend clubs; appoint or remove a club's admins; act as admin in any club |

- `requireAdmin(req, clubId)` passes for an active admin of that club or a platform
  admin. `requireMember(req, clubId)` requires an active membership of that club.
  Every club-scoped callable takes `clubId` in its input (strict schemas reject its
  absence); none infer it.
- The **last-admin guard** is per club. A platform admin is not counted as a club's
  admin, and needs no membership to administer a club.
- A platform admin acting inside a club is audited in both that club's `auditLog`
  and `platformAuditLog`. Platform-admin status is granted only by script (as
  `make-admin.ts` does today), never by a callable.
- **Act-on-behalf** stays club-scoped: an admin of club A can act for a member only
  within club A.
- **Sign-in email.** `updateMember` (added 2026-11-27) lets a club admin change the
  address a member signs in with. With several clubs that address is shared, so a
  club admin may change it only when the person belongs to no other club; otherwise
  it is self-service (with verification) or platform-admin only. A club admin can
  still change that club's *contact* email on the membership doc.
- **Deactivation and erasure are per membership.** The Auth user is disabled and its
  tokens revoked only when no active membership remains anywhere; `beforeSignIn`
  requires at least one active membership. `eraseMember` scrubs one club's membership
  and that club's references; the Auth user and `userPrivate` go when the last
  membership is erased.

#### B14.4 Rules (spec delta to §10)

```
helpers:
  membership(clubId) = get(/databases/$(db)/documents/clubs/$(clubId)/members/$(request.auth.uid)).data
  isMemberOf(clubId) = request.auth != null && membership(clubId).active == true
  isClubAdmin(clubId)= isMemberOf(clubId) && membership(clubId).role == 'admin'
  isPlatformAdmin()  = request.auth != null && exists(/databases/$(db)/documents/platformAdmins/$(request.auth.uid))
  canAdmin(clubId)   = isClubAdmin(clubId) || isPlatformAdmin()

clubs/{clubId}                     read: isMemberOf(clubId) || isPlatformAdmin()
clubs/{clubId}/members/{id}        read: canAdmin(clubId) || (isMemberOf(clubId) && (resource.data.active == true || isSelf(id)))
clubs/{clubId}/programmes/…        as §10, with isMemberOf(clubId) / canAdmin(clubId)
clubs/{clubId}/entries/{id}        read: canAdmin(clubId) || isMemberOf(clubId)
clubs/{clubId}/teams/{id}          read: canAdmin(clubId) || isMemberOf(clubId)
clubs/{clubId}/invites/{id}        read: canAdmin(clubId) || (isMemberOf(clubId) && uid in [from, to])
clubs/{clubId}/visitors/{id}       read: canAdmin(clubId) || (isMemberOf(clubId) && createdByMemberId == uid)
/{path=**}/entries/{id}            read: resource.data.memberId == request.auth.uid      // collection group: "my entries, all clubs"
/{path=**}/invites/{id}            read: request.auth.uid in [resource.data.fromMemberId, resource.data.toMemberId]
users/{id}, userPrivate/{id}       read: isSelf(id)
notifications/{id}                 unchanged
platformAdmins, platformAuditLog, clubs/*/auditLog|imports|integrity: read/write false
all writes: false, except notifications read/readAt as today
```

Rules tests gain a club matrix per collection: member of A reads A, cannot read B;
admin of A cannot read or administer B; platform admin reads both; a person in A and
B reads both; the collection-group "my entries" query succeeds with no club filter
and returns nothing belonging to anyone else. A suspended club reads as empty to
members (decide in build: a `status` check in `isMemberOf`, at one extra `get()`).

#### B14.5 Callables and server behaviour

- Every callable in §9.2 that touches club data gains `clubId`. Person-level
  callables do not: `requestLoginCode`, `verifyLoginCode`, password callables,
  `updateMyPrefs`, `registerDevice` / `unregisterDevice`, the iCal token callables.
  `updateMyContact` becomes per club (it edits a membership's phone).
- New, platform admin only: `createClub`, `updateClub` (name, colour, email
  settings, status), `setClubAdmin` (appoint or remove, bypassing the per-club
  last-admin guard only when appointing). Club admins get `updateClubSettings` for
  the display fields of their own club.
- **Invariants (§7) are per club**, unchanged in substance: `validatePairingGroup` /
  `validateTeamGroup` run over one club's entries.
- **Cross-club clashes are warned, not blocked.** A person booked at two clubs at
  overlapping times is shown the clash (B14.6); neither club's callable refuses,
  because one club must not be able to read or depend on another's bookings.
- **Cross-club partners.** Bringing someone who is not a member of the hosting club
  uses the existing visitor mechanism (§12), even if they are a member elsewhere.
  §12.5 visitor promotion stays per club.
- **Notifications** stay per person and carry `clubId`; titles name the club when
  the recipient belongs to more than one. Preferences stay per person, with an
  optional per-club mute. Partner Steward alerts (B11) and broadcasts are per club.
- **iCal feed (B1)** stays one token per person and merges all clubs, with the club
  short name in each event summary; an optional `club=` parameter filters.
- **Scheduled jobs** (`purgeExpired`, digests, the integrity sweep) iterate clubs.
  Rate limits stay per person / per IP.

#### B14.6 UI (web, iOS, and Android per B13)

Recommended: integrated where the screen is about the person, club-scoped where it
is about a club. A club picker as the first screen was considered and rejected as the
default: the main value to a two-club member is seeing their week and any clashes in
one place, and a picker makes them look twice.

- **One-club member.** Identical to today. The club's name shows in the header;
  there is no switcher, no badges, no extra step.
- **Person-centric screens merge all clubs:** Home ("my card"), Calendar, Invites,
  Notifications. Each item carries a club badge (short name + the club's colour),
  filter chips select clubs, and overlapping sessions at different clubs are marked
  as a clash.
- **Club-centric screens show one club:** Programme, Members directory, Visitors,
  Teams, and all Admin screens. A header switcher picks the current club and
  remembers the last choice per device. Opening a session from the merged calendar
  sets the current club to that session's club.
- **Admin** appears only for clubs the person administers and is always scoped to
  the current club, with the club named in the admin header so it is never
  ambiguous whose members are being edited. Platform admins get a further
  **Platform** area: clubs list, create / suspend, appoint admins, and can switch
  into any club.
- **Routes.** Personal: `/`, `/calendar`, `/invites`, `/notifications`, `/profile`.
  Club: `/c/{clubId}/programme`, `/c/{clubId}/session/{id}`, `/c/{clubId}/members`,
  `/c/{clubId}/admin/…`. Pre-existing links (`/session/{id}`, emailed deep links)
  redirect to the person's only club, or to a chooser if they have several.
- **Profile** shows each membership separately (the name, phone and grade that club
  holds), since those are per club.
- **Sign-in** is unchanged: an email identifies the person, not a club.

#### B14.7 Email senders

Per-club SMTP credentials are **not** required to make mail look like it comes from
the right club, and are not recommended.

- **Today.** Production sends through `smtp.gmail.com` as one consumer Gmail
  account (a personal mailbox; its login is the `SMTP_USER` secret), with the display
  name "Orewa Bridge Club". This is not a Google Workspace relay, despite §19's
  "prefer the Workspace SMTP route". It is adequate for one club.
- **Why it does not stretch to several clubs.** Gmail accepts any display name, so a
  per-club name works, but every club's mail would still come from that one address.
  A consumer account is capped at roughly 500 recipients a day and can be throttled
  or locked when Google judges it to be sending automated mail; several clubs'
  digests and login codes share that one allowance. And it ties every club's
  sign-in to one personal account: if it is locked or its app password revoked,
  nobody at any club receives a login code.
- **Recommended: move to a transactional provider when the second club is
  onboarded** (stage 3 of B14.8), rather than waiting for a club to ask for its own
  domain. Implement one of the stubbed providers in `email/provider.ts` (Postmark
  preferred: transactional-only and fast, which suits time-sensitive login codes;
  Amazon SES is the cheapest alternative). One platform API key (`EMAIL_PROVIDER_KEY`,
  already defined in `lib/secrets.ts`) covers every club. It also gives delivery,
  bounce and complaint visibility, which the Gmail relay does not: today a login
  code that never arrives is invisible.
- **Sender identity per club**, on `clubs/{clubId}` — non-secret strings only:
  - `emailFromName` (display name) and `emailReplyTo`: always. Recipients see the
    club's name and replies reach the club.
  - `emailFromAddress`: optional, only for a club with its own domain
    (`noreply@theirclub.org.nz`). The club adds the provider's DNS records (SPF/DKIM)
    once and the platform admin marks the domain verified; until then, and for a
    club with no domain, mail goes from the platform's own verified address under
    the club's display name.
- **Per-club SMTP credentials** (each club supplies its own relay login) are the
  last resort. If ever needed, the password goes in Secret Manager under a
  per-club name and `clubs/{clubId}` holds only the secret's name, never the
  secret; Firestore is not a credential store. This also multiplies deliverability
  and support problems by the number of clubs.
- **Account-level mail has no club.** Login codes and password notices are about
  the person, and `requestLoginCode` must not reveal membership, so they are sent
  under the platform's name (or, for a one-club person, optionally that club's
  name once the code path already knows the address is valid; decide in build).
- **Build notes.** `EmailMessage` gains optional `fromName`, `fromAddress` and
  `replyTo`; templates take the club's name instead of the hard-coded "Orewa Bridge
  Club". The login-code timing safeguard from the 2026-11-16 review (`warm()`,
  uniform response time for known and unknown addresses) must be re-established
  against the new provider's API. The provider becomes another processor of member
  email addresses and must be named in the privacy policy (§8.1 "Privacy law").

##### Settled with Neil, 2026-12-12

What forced it: on 2026-12-11 Google stopped accepting the Gmail app password
and no sign-in code could be sent to anyone until it was replaced.

- **Provider: Postmark.** Mailtrap and Resend were compared and not chosen.
  Start on the free plan (100 a month; production sent 31 in the 30 days to
  2026-12-12) and move to Basic before a club goes live for all its members:
  the free plan refuses mail over its limit, sign-in codes included.
- **Two kinds of club.** `official`: the club has approved the programme.
  `grassroots`: members brought it in. Orewa is grassroots today.

  | | Official | Grassroots |
  |---|---|---|
  | From address | the club's own domain once its DNS is verified; otherwise `{clubId}@mail.bridgeprogramme.nz` | `{clubId}@mail.bridgeprogramme.nz` |
  | From name | the club's name | `Bridge Programme (Club Name)` |
  | Reply-To | the club's `contactEmail` | `{clubId}-admin@bridgeprogramme.nz` |
  | Footer | none | "Sent by Bridge Programme for members of Club Name. Not an official club mailing." |

  A grassroots club's committee must never find mail that looks as though they
  sent it. A platform admin moves a club from one to the other.
- **Sending is from a subdomain**, `mail.bridgeprogramme.nz`, so nothing sent
  in bulk can harm the main domain. Sign-in codes come from
  `signin@mail.bridgeprogramme.nz`.
- **Addresses people can write to**, on the main domain: `support@` (help with
  the programme; shown on Help, Privacy and in footers), `{clubId}-admin@` (a
  club's administrators; survives a change of secretary), `postmaster@` and
  `abuse@` (to support). **Forwarding is set up by hand** per club at the
  registrar; following the app's admin list automatically is not built.
- **Admin broadcasts go on Postmark's broadcast stream**, everything else on
  the transactional one. Declared to Postmark in the account application.

*DNS as it stands (2026-12-12):* Postmark's DKIM key and Return-Path CNAME are
on `mail.bridgeprogramme.nz` and verified. The registrar's preset already
publishes `p=reject; sp=reject` DMARC with strict alignment, `v=spf1 -all` and
an empty DKIM key on the bare domain; mail from the subdomain passes on DKIM.
Relaxing alignment and adding a report address is optional and not done.

*Build order:*

1. The Postmark provider behind `EMAIL_PROVIDER`; every sender binds its key.
   Then the switch: `EMAIL_PROVIDER=postmark` and the new `EMAIL_FROM`, with
   the privacy page naming Postmark. SMTP stays configured as the fallback.
2. Per-club identity on the club record (kind, From name, Reply-To, footer),
   set from the Platform screen; broadcasts on the broadcast stream.
3. The inbound addresses, and `support@` shown in the app.
4. A club's own sending domain, when an official club asks.

*To do by hand (Neil), as of 2026-12-12:*

- [x] **Forwarding at Squarespace** (done 2026-12-12). Domains → `bridgeprogramme.nz` → Email
  Forwarding → Add rule, one each for `support`, `orewa-admin`, `postmaster`
  and `abuse`, all to Neil's own mailbox. Named addresses only (no catch-all),
  so each new club needs its own `{clubId}-admin` rule. It refuses if the bare
  domain has MX records. Then send a test to `support@` from another account.
  `EMAIL_INBOUND_DOMAIN` must not be set in production until this works.
- [ ] **Postmark server token** saved as `EMAIL_PROVIDER_KEY`, once Postmark
  approves the account (run `firebase functions:secrets:set` in a real
  terminal).

*Built so far (2026-12-12):* the provider in step 1. Production still sends
through SMTP until the switch.

*The switch (2026-12-12):* Postmark approved the account (free plan).
Production is `EMAIL_PROVIDER=postmark`, account mail from
`signin@mail.bridgeprogramme.nz`, with `EMAIL_SENDING_DOMAIN` and
`EMAIL_INBOUND_DOMAIN` set, so a club's mail comes from `{clubId}@mail.…` and a
grassroots club's replies go to `{clubId}-admin@…`. Replies to account mail go to `support@`
(`EMAIL_REPLY_TO`): the sending subdomain receives nothing. The privacy page names
Postmark; Help and Privacy show `support@` (`SUPPORT_EMAIL`,
`shared/src/brand.ts`). Still to do before a club goes fully live: the Basic
plan.

*Step 2, first part (2026-12-12):* `Club.kind` (`official` or `grassroots`;
absent means grassroots), set by a platform admin in the club's Rename dialog.
`email/clubSender.ts` signs every email sent for one club: invitations, "you're
in", the closing note, and both visitor courtesy emails. The From name and the
grassroots footer apply at once, on any provider. The addresses wait for two
settings, so they can be switched on with Postmark and the forwarding rather
than before: `EMAIL_SENDING_DOMAIN` (From becomes `{clubId}@` that domain) and
`EMAIL_INBOUND_DOMAIN` (a grassroots Reply-To becomes `{clubId}-admin@` that
domain). An official club's Reply-To is its `contactEmail` regardless. Not yet
done: notification and digest emails, which are addressed to a person and
carry no club; and broadcasts on the broadcast stream.

#### B14.8 Staging

Each stage ships on its own. The order puts the data model first with no visible
change, gets a second club live before any multi-club UI exists, and leaves the
largest UI work until someone actually belongs to two clubs (staging agreed with
Neil 2026-11-27).

**Stage 1 — new data model, identical UI.** The web code changes; nothing a member
sees does. The client resolves "the current club" as the member's only club
(`users/{uid}.clubIds[0]`) and passes it everywhere.

- **1a. Thread the club through the code; data untouched.** *(Done 2026-11-27, #144.)* Every `paths` builder,
  callable schema and client hook takes a `clubId`, but the builders still return
  today's paths and callables default a missing `clubId` to `orewa`. A pure
  refactor: deployed like any other change, no data risk, full test suite green.
- **1b. Move the data and flip.** *(Live 2026-11-28, #145. Cutover run per
  `docs/ops-runbook.md` "Stage 1b cutover": 793 documents copied, the catch-up copy
  after the deploy found nothing changed, migration closed. The old top-level
  collections remain as the cutover snapshot until stage 1c.)* A script copies every club-owned collection under
  `clubs/orewa`, splits `members` into `users` + membership, renames
  `memberPrivate` → `userPrivate`, and the `paths` builders and `firestore.rules`
  switch to the new layout in the same deploy. Rehearsed on the emulator against a
  production export; run in a short maintenance window at a quiet time. Old
  collections are left in place, unwritten.
  - *Stale tabs:* a browser tab still running the pre-flip bundle gets
    permission-denied until it reloads (`PwaUpdater` handles this); expect a brief
    blip, hence the quiet time.
  - *Rollback* is clean only until members write to the new layout, so the
    verify-and-decide window is minutes: a scripted check (document counts per
    collection, `runPairingSweep` clean, sign-in + one booking by hand) immediately
    after the flip, then either proceed or flip back.
- **1c. Clean up.** *(Built 2026-11-28: `clubId` is required on every club-scoped
  callable and the server default is gone; `delete-legacy-collections.ts` removes the
  old collections — see `docs/ops-runbook.md`.)* Delete the old collections, make
  `clubId` required in every schema, remove the `orewa` default.

**Brought forward (2026-11-28, Neil: a test club).** Three pieces from later stages
were built early so a second, fake club could exist alongside Orewa:
(a) the server's registry of clubs is now the `clubs` collection (`clubOf`,
`allClubs` in `lib/clubs.ts`) rather than a constant, with `status: 'suspended'`
honoured; (b) the stage-4 stopgap — a header club switcher shown only to a person
in more than one club, each screen still showing one club at a time
(`web/src/club/`); (c) `provision-test-club.ts`, which creates a club by script
(there is still no `createClub` callable and no platform admin). iOS still shows
only the default club. See `docs/ops-runbook.md` "Test club".

**Stage 2 — platform admin and club management.** *(Built 2026-11-28:
`platformAdmins`, `platformAuditLog`, `listClubs` / `createClub` / `updateClub` /
`setClubAdmin`, the Platform area at `/platform`, and `make-platform-admin.ts`.
One deliberate difference from B14.3 as first written: a platform admin has NO
rights inside a club. `requireAdmin` and the rules were not widened; to administer
a club they appoint themselves one of its admins, which is audited. That keeps a
platform admin's browser from ever holding a general read of every club's members,
and avoids a second class of "admin without a membership" through every member
screen. `updateClubSettings` for club admins and per-club email identity (B14.7)
are not built yet. See `docs/ops-runbook.md`.)* `platformAdmins`,
`platformAuditLog`, `createClub`, `updateClub`, `setClubAdmin`, and the Platform
admin area. The first visible change, and visible only to a platform admin.

**Stage 3 — a second club goes live, still no multi-club UI.** Possible as long as
nobody belongs to both clubs yet: the new club's members see exactly what Orewa's
see, under their own club's name. Needs:

- every hard-coded "Orewa"/"OBC" string (web screens, email templates, the iCal
  feed, the iOS app) replaced by the club's name or the platform's name;
  *(Built 2026-11-29. The product is **Bridge Programme** (`PRODUCT_NAME`,
  `shared/src/brand.ts`; Neil, to match the planned `bridgeprogramme.nz`). The rule:
  where one club is in view its `Club.name` is shown; something addressed to a
  person (sign-in code, digest, password notice, the calendar feed's name) names
  their club when they are active in exactly one and the product otherwise
  (`brandNameFor`), which also avoids revealing which clubs a two-club person is
  in. The page title and PWA manifest are the product's name; the tab title adds
  the club once signed in. Each calendar event's location is its club's name.
  `Club.contactEmail` (optional, set from the Platform area) replaces the single
  `CLUB_CONTACT_EMAIL` setting for visitor removal requests; the original club
  falls back to the old setting until its record carries one. `Club.address`
  (optional, one line, same place) follows the name in each event's location. Left alone on
  purpose: the feature name "dance card"; the iOS app's display
  name, bundle and the Firebase project id (B14.10 "Branding"); the email
  From name, which is part of B14.7. Calendar event ids changed from
  `{entryId}@obc-dance-card` to `{entryId}.{clubId}@bridge-programme` (Neil,
  2026-11-29): the club id is included because entry ids are unique only within
  a club and the feed merges clubs. A subscribed calendar replaces its events on
  the next refresh; only a one-off imported copy of the old file would be left
  behind as duplicates.)*
- the transactional email provider and per-club sender identity (B14.7);
- a decision on what a person who is in both clubs sees before stage 4. Provisioning
  must not silently create that state: either `addMember`/`importMembers` refuse (or
  warn on) an email that already has a membership elsewhere until stage 4 ships, or
  the stopgap below is built first.
  *(Decided 2026-11-29, Neil: no guard. The stopgap exists — the header club
  switcher, each screen showing one club at a time — so a person may be added to a
  second club at any time, and `addMember`/`importMembers` attach the membership
  to the existing person without warning.)*

**Stage 4 — multi-club UI** (B14.6): header switcher, club badges, merged Home and
Calendar, clash marker, merged iCal feed, routes under `/c/{clubId}`. Needed only
once the first person belongs to two clubs. Stopgap if one appears earlier: the
header switcher alone, with every screen scoped to the chosen club.

*(Web, built 2026-11-29 — merged My card and Calendar.)*

- **One-club members see no change** (Neil): no filter, no badges, nothing extra
  read. Their Home and Calendar tests were left untouched.
- **"Clubs shown"** (Neil: "a way to see only one club, or better a subset — I may
  be an associate member of a club yet rarely play there"). One line at the top
  of My card and Calendar — "Clubs shown: All", or the shown clubs' short names —
  opens a dialog of checkboxes with Save and Cancel (Neil: it is changed rarely,
  so it should not take up the page). At least one club must stay ticked. One
  choice serves both
  screens and is saved on the person's account, so it is the same on every
  device (Neil): `users/{uid}.hiddenClubIds`, written only by the person-level
  callable `setHiddenClubs({ hiddenClubIds })`, which keeps only clubs the caller
  belongs to and refuses to hide them all. The *hidden* set is stored, so a club
  joined later shows by default. A hidden club stays reachable through the header
  switcher. Hiding is display only: it changes no membership, notification or
  calendar feed.
- **How the merge works.** Each club's card and calendar are built by the
  single-club functions from that club's data alone (ids collide across clubs,
  so sessions are never pooled) and the results are laid side by side
  (`web/src/lib/merged.ts`). The current club's data comes from the app-level
  providers; each other shown club is read by `OtherClubsProvider`.
- **A day's status across clubs:** booked anywhere means booked; otherwise the
  most actionable status wins (seeking, then open, then unavailable).
- **Clash:** booked at two different clubs on the same day with start times less
  than a session (three hours) apart. Marked on both sessions, in a warning, and
  on the month/year cell ("!", dashed outline, and in the cell's label).
- **Badges:** the club's short name beside each series on My card, each session
  in the Calendar list and each line of the month's series key; the club's colour
  is only the badge's border.
- **Routes:** only `/c/{clubId}/session/{year}/{id}` exists so far. It makes that
  club current and then shows the ordinary session page; a session at the current
  club keeps its plain address.
- **Acting on behalf of a member** is about one member of one club: the merged
  views then show the current club alone, with no filter.
- **"Set availability…"** on the Calendar acts on one club at a time. With
  several clubs in view its dialog has a Club picker (Neil), starting on the
  current club, and previews against the chosen club's sessions; with one club
  in view it acts on that club, and for a person who belongs to several the
  dialog's title names it ("Set availability for Orewa").
- **Em dashes** in everything a person reads (web, notifications, emails, the
  calendar feed, iOS) are written without spaces around them (Neil, 2026-11-29):
  "Booked—with Pat Partner", not "Booked — with Pat Partner".
- **Invites** (built 2026-11-29) lists incoming, sent and recently resolved
  invites from every club the person belongs to, newest first, and the count on
  its menu item covers them all. **"Clubs shown" does not apply** (Neil,
  2026-11-29): an invitation from a club someone rarely plays at is the one
  they would otherwise miss. Someone in several clubs sees the club's badge on
  each row; a one-club person sees no change. Accept, decline and withdraw are
  sent to the invite's own club without switching. Another club's rows are
  described from that club's own names, programme and teams, read only while
  the Invites screen is open and only for clubs that have an invite to show.
  A session page still looks only at its own club's invites. While an admin is
  acting on behalf of a member, only the current club is read. No server or
  rules change.
- **Not built yet:** the other `/c/{clubId}/…` routes; the same for iOS;
  Profile showing each membership.
- **iOS (built 2026-12-13):** the app no longer shows only the default club.
  `ClubsModel` reads `users/{uid}.clubIds`, chooses the club as the web does
  (the remembered choice, else the default club, else the first), and sets
  `Club.current`; `AuthModel` reads the membership only once the club is
  known. Someone in several clubs gets a switcher at the top of each tab and
  in Profile; on a switch every store re-subscribes and the tab view is
  rebuilt. A notification whose payload carries `clubId` opens in that club.
  The Invites inbox (built 2026-12-13) lists every club's invites as the web
  does: `OtherClubsInvitesStore` reads the clubs not in view, each row names
  its club for someone in several, and accept, decline and withdraw go to
  the invite's own club. My card (built 2026-12-13) merges the clubs shown,
  as the web does: `OtherClubsDataStore` reads each shown club that is not in
  view with the ordinary single-club stores fixed to that club, `MergedLogic`
  is the port of `web/src/lib/merged.ts` (clashes, groups, past rows),
  "Clubs shown" is on the card and saved with `setHiddenClubs`, and a row at
  another club makes that club current before opening its session. The
  Calendar (built 2026-12-13) merges the same way in all three views: the
  club's short name beside each session in the list and each line of the
  month's series key, "Clash" in the list, "!" and a dashed outline on a
  clashing day cell, the clash dates in a warning, and a Club picker in
  "Set availability" when several clubs are in view. That completes B14.6
  on iOS; only the `/c/{clubId}/…` addresses have no iOS counterpart.

**Stage 5 — tidy-up.** Convert the review cohort into a demo club and delete
`cohort`, its rules disjuncts and its per-callable checks (B14.2).

- **No backward compatibility is needed for installed clients** (Neil, 2026-11-27):
  the iOS app is not yet released, and the web app updates itself on deploy. Stage 1
  can therefore change paths and callable inputs outright, with no compatibility
  window and no forced-update gate. Revisit only if an iOS or Android build ships
  to members before stage 1b runs.
- B13 (Android) should be built against the multi-club shape if B14 is scheduled
  first, rather than ported twice. The same goes for the iOS app: once stage 1b has
  run, it must use the new paths before it is released.

#### B14.9 Hosting and URLs (Neil, 2026-11-27)

**Intent.** The shared app moves to a club-neutral address, `dance-card.web.app`.
`obc-dance-card.web.app` stays as Orewa's own front door: for someone who is not
signed in, a sign-in page skinned for Orewa Bridge Club.

**Sketch.** One web build, served from several Firebase Hosting sites in the one
project: the neutral site plus one site per club that wants its own address.

- **The host selects the club, not the data.** A small host → `clubId` map (in
  `clubs/{clubId}.hostnames`, readable before sign-in, or baked into the build)
  lets a club host show that club's name and colours on the sign-in screen and
  preselect it as the current club. Membership still decides what a person can
  see; the host is presentation only and grants nothing.
- **Sign-in does not carry across hosts.** Firebase Auth keeps its session per
  origin, so a person signed in at `obc-dance-card.web.app` is not signed in at
  `dance-card.web.app`. Two workable shapes, to be chosen:
  - *Club host is the whole app* (recommended): the same app runs on both hosts.
    A one-club member can live entirely on their club's address; the neutral
    address is for multi-club members and for clubs without their own.
  - *Club host is only a front door*: it shows the skinned sign-in page and then
    sends the person to the neutral address, where they must sign in (again).
    Simpler to reason about, but a login page that cannot log you in to itself
    is a poor experience; it only works well if the sign-in itself happens on
    the neutral host after the redirect.
- **A site id is not guaranteed.** Hosting site ids are global across all Firebase
  users; `dance-card` must be checked for availability and reserved early. A
  custom domain avoids the question and is the better long-term address.
- **Everything that names the host must follow:** Firebase Auth authorised
  domains, the App Check (reCAPTCHA) site key's allowed domains, the CSP,
  `WEB_APP_BASE_URL` (links in emails), the hard-coded host in
  `MembershipUnavailableScreen`, the post-deploy smoke test, and the deploy job
  (one deploy, several hosting targets).
- **Things tied to the old address must keep working:** iCal subscriptions already
  handed out point at `…/ical/{token}.ics` on the current host, so the `/ical/**`
  rewrite stays on `obc-dance-card.web.app` indefinitely; a home-screen install
  of the web app is bound to the origin it was installed from, so members who
  installed from the old address stay there unless told to reinstall — another
  reason to prefer "club host is the whole app".
- **Staging.** Independent of the data model. Adding the neutral site alongside
  the existing one can happen any time; the skinned sign-in page needs the club
  record (stage 2); it must be in place by stage 3, when a second club's members
  need an address that is not Orewa's.

#### B14.10 Decisions to confirm (Neil)

- **Contact details per club (recommended) or one shared profile.** Per club avoids
  import conflicts and matches each club's own records; shared is simpler for the
  member to keep current.
- **Cross-club visibility.** Recommended: none. A club's directory and rosters are
  visible only to its members, and nothing reveals to club A that a person also
  belongs to club B.
- **Platform admin's view of personal data** across all clubs needs each club's
  agreement and a line in the privacy policy (§8.1 "Privacy law").
- **Branding.** The app, emails and App Store listing are named for Orewa Bridge
  Club. A neutral product name with the club shown inside is a product decision
  with App Store consequences (rename vs new listing).
- **Hosts** (B14.9): whether a club's own address runs the whole app (recommended)
  or is only a sign-in front door; and whether to use `dance-card.web.app` (if the
  site id is free) or a custom domain.
- **Email sender** (B14.7): confirm the move off the personal Gmail relay to a
  transactional provider at the second club, which provider, and whether any club
  needs its own from-domain.
- **Review cohort → demo club** (recommended) or keep `cohort` alongside clubs.

**Built 2026-12-10: the sign-in page says what the site is and names the club**
(Neil). The rest of B14.9 (several Hosting sites, a custom domain) is not built.

- The sign-in page now opens with the product's name, a line saying what the
  site is for, and the club's name when something says which club:
  1. a club's own sign-in page, `/c/{clubId}`: a page at an address of its
     own, to bookmark and to give the club's members (Neil: one link per
     club). For a signed-in member it makes that club current and goes home;
  2. the address the person arrived at, when a club lists it in
     `clubs/{clubId}.hostnames` (set in Platform → Rename → "Web addresses";
     a host belongs to at most one club);
  3. the club last used on this device.
- 1 and 2 are answered by `clubFrontDoor({ clubId?, host? })`, an
  unauthenticated person-level callable that returns only an active club's
  id, name, short name and colour. It is presentation only: membership still
  decides what a signed-in person sees. The club record itself stays readable
  by its members only.
- With no club known the page names the product alone.

#### B14.10 Weekends (built 2026-12-01)

The first second club (East Coast Bays) plays on Sunday, which the app could not
represent: the day list, the date helper and the calendar grid all assumed Monday
to Friday.

- **Any day of the week is a programme day.** `WEEKDAYS` is Monday to Sunday and
  `weekdayOfNZ` answers for every date; `importProgramme` accepts `saturday` and
  `sunday` rows and still refuses a date that does not fall on the day written
  against it. No data migration: existing documents only ever held Monday to
  Friday.
- **A Monday-to-Friday club sees no change.** The Month and Year calendars grow
  Saturday and Sunday columns only when a session in view falls on one (in the
  merged calendar, when any club in view has one, so the clubs' grids line up).
  Day pickers ("Set availability", Broadcast) offer Monday to Friday plus only
  the weekend days in use.
- **iOS** has the same rule.
- **Still one programme per day of the week.** A club with two sessions on the
  same day (East Coast Bays' Wednesday: in the clubrooms and online) can load
  only one. Not designed; sessions are identified by day and date throughout.

### B15. Grass-roots onboarding: a club that starts with one member (captured 2026-11-29, not designed in detail, not scheduled)

**The idea (Neil).** B14 assumes a club arrives through its committee: the committee
agrees, supplies the roster, and an admin imports it ("committee-first"). The other
way in is one member who starts using the app on their own; when they invite a
partner who is not on it, that person gets an email inviting them to accept and
register ("grass-roots").

**Recommendation: committee-first is the main path; grass-roots is a later, limited
mode** that converts to a normal club when the committee signs on.

**Why it is a different product, not just a different sign-up.**

- *Who is responsible for the data.* Committee-first, the club holds the roster and
  the app is its tool. Grass-roots there is no club behind it, so the platform
  operator is the agency holding people's details (§8.1 "Privacy law"); the privacy
  page and policy must say so.
- *Who supplies the programme.* The app is built on a club's published sessions.
  With no committee, the first member types it in and nobody can vouch for it.

**What it collides with today.**

- *No links in email* (§8.1 "Phishing conditioning"). An "accept and register"
  email is exactly what that rule forbids. The invitation must be link-free too:
  "go to the site and enter this code", using the existing email-code sign-in.
- *The directory.* Members see every member's name and phone. In an unverified
  club anyone could claim membership to read it, so an unofficial club's directory
  holds only people who registered themselves, with what they chose to share.
- *Unsolicited email.* Invitations go to people who never agreed to hear from the
  app (NZ Unsolicited Electronic Messages Act 2007). Needs: one invitation per
  address per inviter, a per-inviter daily cap, a "do not email me again" that is
  honoured platform-wide, and no reminders. It also puts the sending domain's
  reputation (B14.7) in the hands of members.
- *Sign-in requires an active membership* and accounts are created only by an
  admin. Grass-roots needs self-registration: prove the email with a code, then
  give a name.

**What already exists.** Most of the flow: a member adds a non-member partner as a
visitor with an email (§12), the visitor gets a courtesy email, and
`promoteVisitorsForNewMember` links them when that person becomes a member.
Grass-roots is that plus self-registration and an invitation in the courtesy email.

**Sketch.**

1. `Club.kind: 'official' | 'unofficial'` (absent = official). An unofficial club is
   created by a member, who becomes its admin; it is labelled everywhere as not run
   by the club's committee.
2. Self-registration into an unofficial club, only by invitation from a member of
   it (the visitor record is the invitation). No open sign-up, no club search.
3. Unofficial clubs: directory limited to registered people; no roster import; no
   Partner Steward; programme entered by its admin (copying a previous year or
   another club's as a template is the obvious help).
4. *Conversion.* When the committee signs on, a platform admin flips the club to
   official and the roster import matches existing accounts by email, as it
   already does for a person who belongs to another club.

**Open questions.** Whether two members can each start an unofficial club for the
same real club, and how they are merged; whether a committee can object to an
unofficial club using its name; what an invited person sees of the inviter before
registering; cost of abuse handling for a one-person operation.

**Constraint on earlier work.** Nothing in B14 stages 3 and 4 should assume every
membership was created by an admin or that every club has a verified roster; both
stay true until this is built, but should not be baked into rules or schemas.

#### B15.1 Members invite members, with the invitee's acceptance and an admin's approval (designed 2026-12-10, Neil; being built)

**What Neil asked for.** A club's member list should be able to grow from the
inside: someone using the app invites a fellow member by giving their name and
email address. The invited person has to accept (which proves the address is
theirs), and a club admin has to OK them (which keeps people who are not members
of the club out). This is narrower than B15 above: the club already exists and
has an admin; only the roster is grass-roots. It needs none of B15's "unofficial
club" machinery, and it is the first step if that is ever built.

**The rule in one line.** A person becomes a member of the club when, and only
when, **they have accepted and an admin has approved**, in either order. Until
both have happened they have no account, cannot sign in, and can see nothing.

##### Decisions

| Question | Decision | Why |
|---|---|---|
| Is it on for every club? | No. `Club.memberInvites: 'off' \| 'approval'`, absent = `off`. A club's admin (or the platform admin) turns it on. | Orewa came in through its committee with a full roster and should see no change. |
| Who may invite? | Any active member of the club (not the review cohort). Admins keep "Add member", which needs no approval. | |
| What does the inviter supply? | First name, last name, email. **Not** a phone number, grade or anything else. | It is someone else's personal data; the inviter gives the minimum needed to reach them. |
| How does the invitee accept? | By using the ordinary sign-in form: they type their email, get the usual 6-digit code, and are shown the invitation instead of the app. | Neil's "by logging in?". No link in the email (§8.1 "Phishing conditioning"), no separate "join" page to find, and the code machinery, limits and uniform timing already exist. |
| Does the invitee get an account when they accept? | No. Acceptance is recorded on the invitation. The account and membership are created at the moment both conditions hold. | No signed-in non-members, so the rules (`isMemberOf`) and every screen stay as they are. |
| Which comes first, acceptance or approval? | Either. The email goes out at once; an admin may approve or decline before or after the person accepts. | Waiting for an admin before emailing would stall the common case; an admin who knows the member can approve at once so acceptance completes it. |
| Who approves? | Any admin of that club. | A separate "membership secretary" role is not worth it yet. |
| Phone number? | Not needed. The invitee may add their own at acceptance (optional), told that club members will see it. | The directory already tolerates a blank phone; a number supplied by a third party is the wrong source. |
| Can the inviter book them before they have joined? | Yes (Neil, 2026-12-11). When the dialog is opened from a session's partner picker it offers "Book them as my partner for this session". That makes an ordinary visitor (§12) with the same name and email and books them, exactly as "Add a visitor" does today. | The inviter usually wants a partner for a particular session, not a roster entry. |
| Who hears about an admin's decline? | The inviter always; the invitee **only if they had accepted** (Neil, 2026-12-11). | Someone who accepted should not be left waiting for an answer that will not come. Someone who ignored the invitation should not get a second email about it. |
| Two members invite the same person? | One invitation, several inviters (Neil asked, 2026-12-11). The second member is told "Pat has already been invited—we've added your name" and is added to the invitation. No second email goes out. Each inviter sees it under "People you've invited" and is told when the person joins or is declined; the admin sees every inviter's name. Withdrawing removes only that inviter; the invitation closes when the last one withdraws. | The invitee must never get two emails for one club, and two members vouching is useful evidence for the admin. |
| Invited by more than one club at once? | One code answers all of them (Neil, 2026-12-11). After the code the person sees each club's invitation as its own card, with its own Accept / "I'm not a member", and answers them separately. Each club still sends its own invitation email. | The clubs know nothing of each other's invitations, and membership is decided club by club. |
| Accepted, but no admin decides? | Acceptance restarts the 30 days. Admins are told at once, and reminded (in app and digest) after 7 and 21 days while it waits. If it is still undecided at 30 days it closes exactly like a decline: every inviter is notified and the invitee gets the closing email. | Neil, 2026-12-11. Nobody who accepted is left waiting without an answer. |
| What address does the email give? | The club's own web address (`Club.hostnames[0]`) when it has one; otherwise the platform's address followed by `/c/{clubId}`. Never a hard-coded domain. Invitations cannot be turned on until one of the two is set. | Neil, 2026-12-11. The examples below show `bridgeprogramme.nz/c/orewa` only as a stand-in. |
| Grade? | The invitee picks Junior / Intermediate / Open / Not sure and may give their NZ Bridge computer number. The admin confirms or changes the grade when approving. No automatic lookup (see below). | |

##### What each person sees

**The member who invites.** On Members, for a club with invitations on:

```
Members                                   [ Invite a member ]
…
People you've invited
  Pat Partner     pat@example.org    Waiting for Pat to accept     [Withdraw]
  Sam Sample      sam@example.org    Waiting for the club to confirm
```

```
┌ Invite a member ─────────────────────────────────────────┐
│ First name  [            ]   Last name  [            ]   │
│ Email       [                              ]             │
│                                                          │
│ We'll email them an invitation to join Orewa Bridge Club │
│ here. A club administrator confirms each new member.     │
│ Only invite people who are members of the club.          │
│                                   [Cancel] [Send invite] │
└──────────────────────────────────────────────────────────┘
```

The same dialog opens from "Can't find them? Invite them" under an empty result
in the partner picker and the Members search. Answers the inviter can get:
"Invitation sent", "Pat is already a member" (the directory shows this anyway),
"Pat has already been invited—we've added your name" (see Decisions), or a daily-limit message. The answer never
reveals whether the address belongs to a member of some *other* club. When the
person becomes a member the inviter is notified: "Pat Partner has joined—you
can now invite them to play."

**The person invited.** One email, no link:

> **Pat Smith has invited you to join Orewa Bridge Club on Bridge Programme**
> Bridge Programme is where the club's members book sessions and find partners.
> To accept, go to **bridgeprogramme.nz/c/orewa** and enter this email address
> where it says "Sign in". We'll send you a code to type in.
> If you are not a member of Orewa Bridge Club, or don't want this, ignore this
> email: nothing happens, and you won't be reminded. To stop all invitations to
> this address, go to the same page, enter the code, and choose "Don't email me
> again".

At the club's sign-in page they enter their email and the code, and see:

```
BRIDGE PROGRAMME
Orewa Bridge Club
Pat Smith has invited you to join.

First name  [Pat      ]   Last name  [Partner   ]      ← as the inviter typed; editable
Phone (optional)  [              ]   Club members will be able to see this.
Grade  ( ) Junior ( ) Intermediate ( ) Open (•) Not sure
NZ Bridge number (optional)  [        ]

[ Accept ]     [ I'm not a member ]     Don't email me again [ ]
```

After Accept: "Thanks. Orewa Bridge Club's administrator will confirm your
membership; we'll email you when that's done." If an admin had already approved,
they are signed straight in. Once approved they get a second email, "You're in:
go to bridgeprogramme.nz/c/orewa and sign in with this address", again with no
link.

Someone who **already uses the app at another club** needs no code: the
invitation appears in their Invites inbox ("Pat Smith has invited you to join
Orewa Bridge Club") with Accept and Decline, and on approval the club is added
to their switcher.

**The admin.** Admin → Members gains a "Waiting to join" section with a count
badge on the Admin menu, and admins are notified (in app, push, digest) when
someone has accepted and is waiting on them.

```
Waiting to join (2)
  Sam Sample      sam@example.org   invited by Pat Smith, 3 Dec
     Accepted 4 Dec · says Intermediate · NZ Bridge 31684  [Look up on NZ Bridge ↗]
     Grade [Intermediate ▾]                         [Approve]  [Decline]
  Pat Partner     pat@example.org   invited by Pat Smith, 9 Dec
     Not accepted yet                               [Approve]  [Decline]
```

Approve on a not-yet-accepted invitation means "yes, this is a member": it
completes the moment they accept. Decline closes it and notifies every inviter
"the club did not confirm Pat Partner as a member". An invitee who had already
accepted gets one short email (one who had not hears nothing), "Orewa Bridge Club did not confirm your
membership, so your invitation to Bridge Programme is closed. If you think this
is a mistake, please talk to the club." (not sent to a suppressed address).

##### Data

- The invitation is split in three so that **an inviter never sees what the
  invitee told the club** (review, 2026-12-11):
  - `clubs/{clubId}/memberInvitations/{id}`: what the inviter typed and how it
    stands. `emailLower`, `firstName`, `lastName`, `inviterMemberIds` (one or
    more; the first is the original inviter), `status` (`open` \| `joined` \|
    `declinedByInvitee` \| `declinedByAdmin` \| `withdrawn` \| `expired`),
    `acceptedAt?`, `approvedAt?`, `bookedSessionId?`, `expiresAt`, timestamps.
    Readable by the club's admins and by a member listed in
    `inviterMemberIds`; written by functions.
  - `clubs/{clubId}/memberInvitations/{id}/private/details`: what the invitee
    supplied and what the admin decided. `accepted?: { firstName, lastName,
    phone?, grade, nzbNumber? }`, `approved?: { by, grade }`, `existingUid?`
    (set when the address already belongs to a person). Readable by the club's
    admins only; written by functions.
  - `memberInvitationTickets/{ticketHash}`: `emailLower`, `expiresAt`. No
    client reads it at all.
- `Member.nzbNumber?` (new, optional) and `Club.memberInvites?`.
- `emailSuppressions/{sha256(emailLower)}`: platform-wide "don't email me
  again". Checked before any invitation email; person-level; functions only.
- An invitation that is never accepted expires after 30 days; one that is
  accepted and never decided closes 30 days after the acceptance (see
  Decisions). Closed invitations
  keep name and email for 30 days (so an admin can see what happened), then are
  scrubbed to the email hash, inviter and outcome.

##### Callables (all in `shared/` first, as usual)

- `inviteMember({ clubId, firstName, lastName, email, bookSessionId? })` — active
  member. With `bookSessionId` it also creates the visitor and books them, by
  the existing visitor booking code and under its rules (a full session, a
  locked session or an inviter who is already booked refuses the booking and
  still sends the invitation). The invitation email then adds one line: "Pat
  has put you down as their partner on Tuesday 12 January." Checks
  the club has invitations on, the address is not already an active member or an
  open invitation here, the suppression list and the limits; writes the
  invitation; emails the invitee (or notifies them in-app if `existingUid`).
  A *deactivated* member of this club is not emailed: the request goes to the
  admins as a reactivation.
- `withdrawMemberInvitation({ clubId, invitationId })` — the inviter or an admin.
- `decideMemberInvitation({ clubId, invitationId, approve, grade? })` — admin.
- `respondToMemberInvitation(...)` — the invitee: `clubId` + `invitationId`,
  with a `ticket` when not signed in, or signed in (existing person).
  `{ accept, firstName, lastName, phone?, grade, nzbNumber?, stopEmails? }`.
- `requestLoginCode` / `verifyLoginCode` — extended, not replaced. An address
  with an open invitation and no membership is sent a code like anyone else
  (same response, same timing, so the form still does not reveal who is known).
  `verifyLoginCode` then returns `{ ticket, invitations: [{ clubId,
  invitationId, clubName, inviterNames, firstName, lastName, state }] }`
  instead of a sign-in token: one entry for every club with an open invitation
  to that address, `state` being `toAnswer` or `waitingForClub` (already
  accepted, so the screen says "waiting for the club to confirm" and offers
  nothing to do). The ticket is random, stored hashed, valid 15 minutes, and
  covers the address rather than one invitation; each invitation can be
  answered once with it.
- **Joining** runs in one transaction when `accepted` and `approved` are both
  present: `provisionMember` (the code path "Add member" and the import already
  use: Auth user, `userPrivate`, member record, `users/{uid}.clubIds`), or for an
  existing person just the membership; then `promoteVisitorsForNewMember`, which
  (as on import, §12.5) leaves a session the inviter booked with them as a
  visitor exactly as it is and tells the inviter "Pat has joined—invite them so
  it appears on their card". It does **not** turn the visitor booking into a
  member pairing: the new member has accepted nothing yet (invariant I2).
  *(Changed 2026-12-12, Neil: someone who has already agreed to play with the
  inviter should be able to confirm those sessions once they join. On joining,
  by invitation or by import, each sponsor's plain confirmed bookings with that
  visitor are put to the new member as one pending invite PER SESSION, each
  carrying `Invite.replacesVisitorId`, so they can confirm some and decline
  others (the Invites page also offers "Confirm all"). Until one is answered
  its booking stands exactly as it was. Accepting ("Confirm" on the Invites page) rewrites
  each booking that still stands as a mirrored member pairing, in the same
  transaction as any other acceptance, so I2 holds: the pairing exists only by
  the new member's own act. A session that has locked, a booking since
  cancelled or changed, or a date the new member has since committed elsewhere
  is left out and left alone. Declining, or never answering, changes nothing:
  the sponsor is told and their bookings stay visitor bookings. Each invite
  stays open for 7 days from the new member's first sign-in (never past its
  session): until then it carries `expiryStartsAtSignIn`, which
  `verifyLoginCode` clears, so someone imported long before they first open
  the app still gets their week; someone who has signed in before (a member
  of another club) gets 7 days from joining. Anyone a member invites,
  from a session or from the Members page, becomes that member's visitor
  marked `Visitor.invitedToJoin`, and the partner search lists such people
  alongside members; picking one books the session straight away as a
  visitor booking. The visitor record is deleted once no
  future booking mentions it. A sender with such an invite pending is not
  free on its sessions, unlike every other pending invite.)*;
  audit entries `member_invited` / `member_invitation_approved`; notify the
  inviter; email the new member.
- A nightly job expires and scrubs, and sends the 7- and 21-day reminders to
  admins for accepted invitations still waiting.

##### Abuse, privacy and law

- **Unsolicited email** (Unsolicited Electronic Messages Act 2007): one
  unsolicited email per person per club (the invitation, however many members
  invite them); anything after it goes only to someone who accepted ("you're
  in", or the club's decline). No reminders, a working way to stop them (the suppression list),
  and the sender is identified (the inviter by name, the club, the product).
- **Limits:** 5 invitations per member per day, 20 open per member, one open
  invitation per address per club; the existing per-address and per-IP code
  limits cover the accept step.
- **Data minimisation** (Privacy Act 2020): the inviter gives name and email
  only; the invitee supplies the rest themselves; unanswered invitations are
  scrubbed. The privacy page gains a paragraph on invitations.
- **Nothing is visible before both steps:** the invitee sees only the club's
  name and the inviter's name, which the email already told them.
- **No enumeration:** the sign-in form answers the same for member, invitee and
  stranger. The inviter learns only "already a member of *this* club", which the
  directory shows anyway.
- **Impersonation:** an admin's approval is the check that the person is a real
  member; acceptance is the check that they control the address. Neither alone
  admits anyone.

##### Grade from NZ Bridge: findings and recommendation

- NZ Bridge sets each player's grade (Junior / Intermediate / Open) once a year,
  on 1 January, from rating points, A points and rank; it holds for the season.
  The bands were under review in 2025, so they should not be re-derived here.
- NZ Bridge's website has a public masterpoint search by name or computer
  number that shows points, rank and grade. There is **no documented API**, and
  the site refused an automated request while this was being researched (HTTP
  403).
- **Recommendation: do not look grades up automatically.** Scraping a site that
  blocks automated access is fragile, may breach its terms, and names are
  ambiguous without the computer number. Instead:
  1. the invitee states their grade and, optionally, their NZ Bridge number;
  2. the admin's approval row has a "Look up on NZ Bridge" link that opens NZ
     Bridge's own search in a new tab, and the admin sets the grade;
  3. the number is kept on the member (`nzbNumber`), so a yearly re-grade can
     later be done from a file: clubs already receive their members' grades from
     NZ Bridge, and `members.csv` already carries a grade column;
  4. separately, ask NZ Bridge (the secretary) whether clubs or a tool acting
     for them may have a sanctioned feed. If yes, step 2 becomes automatic.

##### iOS (Neil, 2026-12-11)

- **First build: the app does not break.** A new invitee has no reason to have
  the app (the email sends them to the website), but one may sign in there.
  When `verifyLoginCode` answers with invitations instead of a sign-in token,
  the app shows a plain screen in place of an error: "You've been invited to
  join Orewa Bridge Club. To accept, open *(the club's web address)* in your
  browser and sign in with this email address.", with an "Open in browser"
  button and no form. The response therefore carries each club's web address.
- **Second build: what members do.** "Invite a member" and "People you've
  invited" on Members and in the partner picker, including "Book them as my
  partner for this session"; and, for a person already at another club, the
  club's invitation in the Invites inbox with Accept and Decline.
- **Not on iOS:** the acceptance form for a new person (used once per person;
  the email points to the web) and admin approval (admins work on the web). The
  cost is that someone who installs the app first finishes joining in a browser
  once. A native form can be added later; nothing here blocks it.

##### Build order

*Built so far (2026-12-11): step 1, the server. `shared/` model, schemas and
contracts; rules; `inviteMember` (with booking), `withdrawMemberInvitation`,
`decideMemberInvitation`, `respondToMemberInvitation`, `setMemberInvites`; the
sign-in callables recognise an invited address. Three things differ from the
text above, each on purpose:*

- *`verifyLoginCode` returns `token` as well as `ticket` and `invitations` for
  someone who is already a member of another club, so they can answer on the
  ordinary acceptance screen in the first build. The Invites-inbox version stays
  in the second build.*
- *`setMemberInvites` is its own callable for a club's admins; the platform's
  `updateClub` does not carry the setting.*
- *An admin closes an invitation by declining it; only an inviter withdraws.*

*Steps 2, 3 and 5 followed the same day: the web screens for members, admins
and the invited person, the nightly job (`memberInvitationsNightly`, 03:45 NZ),
the privacy page, manual and runbook. A scrubbed invitation keeps `emailHash`
and has empty `emailLower`, `firstName` and `lastName`. The
uniform-timing test covers an invited address. Step 4 followed: the iOS app
shows "finish in your browser" in place of an error. That completes the first
build. No club has the setting on.*

**First build**

1. `shared/` model, schemas and callable contracts; rules for the new
   collections; `inviteMember` (with `bookSessionId`), `withdraw…`, `decide…`,
   joining; emulator tests (both orders, every refusal, several inviters,
   limits, suppression, an inviter cannot read the private details, no
   cross-club leak).
2. Web: "Invite a member" on Members and in the pickers; "People you've
   invited"; Admin "Waiting to join"; the club setting (refused until a web
   address is set).
3. The invitee's path on the web: sign-in changes, the acceptance screen (one
   card per club), the emails; uniform-timing test extended.
4. iOS: the "finish in your browser" screen.
5. Expiry, reminders and scrubbing job; privacy page; manual and runbook.

**Second build**

6. A person already at another club: the invitation in their Invites inbox, on
   web and iOS.
7. iOS: the inviter's dialog and list. *(Built 2026-12-12: "Invite a member"
   and "People you've invited" under Profile, since iOS has no Members page,
   and "Invite them to join" in the partner search, with "Book them as my
   partner". iOS also confirms sessions booked before joining and lists
   invited people in the partner search, as the web does.)*

##### Settled with Neil, 2026-12-11

- **Booking before they have joined:** in the first build (see Decisions).
- **Who hears about a decline:** the inviter always, the invitee only if they
  had accepted (see Decisions).
- **Several clubs inviting the same person** and **an accepted invitation no
  admin decides** (see Decisions).
- **Two members inviting the same person**, **the address in the email** and
  **what an inviter may read** (see Decisions and Data).
- **Admin-first clubs** (no email until an admin has approved): not in the first
  build. It is a third setting value (`'approvalFirst'`), added if a club asks.
- **Limits and expiry:** 5 a day, 20 open, 30 days, as designed.

### Cross-cutting notes for the backlog

- **B3 is a prerequisite** for B1, B4, and the value of B2 (bulk-setting across the
  year boundary), so schedule it first if these are picked up together.
- **B2's `unavailable` status** and **B4's "open" colour** are two halves of the same
  idea (what am I free for?) — design them together.
- None of these change the security model except **B1**, which adds the first
  token-authenticated unauthenticated read endpoint; give it its own threat-model row
  (token entropy, rotation, rate-limiting, minimal payload, no enumeration) before it
  ships.
- **B14 (multiple clubs) changes the data model, the rules and every club-scoped
  callable.** Anything else in this backlog that adds a collection, a callable or a
  client (notably B13, Android) should be checked against B14 before it is built, so
  it is not written for a single-club shape that is about to change.
