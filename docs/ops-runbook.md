# Ops runbook

## Environments

| Env | Firebase project | Notes |
|---|---|---|
| local | `demo-obc` | Emulator only. No real project; `demo-*` disables all cloud calls. |
| dev | `obc-dance-card-dev` | Optional shared sandbox. **Does not exist** (checked 2026-11-17) — create it before following any step that names it. |
| prod | `obc-dance-card` | Blaze plan. Billing budget alert set at NZ$5. |

Copy `firebase/.firebaserc.example` to `firebase/.firebaserc` and fill in the real
project ids. Copy `firebase/functions/.env.example` to `.env` for local runs.

## First-time setup (prod)

1. Create the Firebase project; upgrade to **Blaze**; set a **budget alert**
   (see "Backups and disaster recovery" below for the exact `gcloud` command).
2. Enable **Authentication** → Email/Password provider. In **Authentication →
   Settings**: turn on "Email enumeration protection" and set a password
   policy (min length 8, require ≥1 letter + ≥1 number) — see
   `docs/security-checklist.md` items 2–3 for the exact click-path and a
   script (`check-auth-config.ts`) that verifies both are on.
3. Enable **Identity Platform** (required for the sign-in blocking function).
4. App Check enforcement on callables is **on by default** (amended
   2026-11-16, security review M3) — there is nothing to set. Make sure no
   `.env`/`.env.local` carries `ENFORCE_APP_CHECK=false` (the CLI loads `.env`
   for every project; a deployed function refuses to start with `false`, so
   the deploy would fail rather than go out unenforced). Configure App Check
   providers (reCAPTCHA Enterprise for web, App Attest for iOS) and Firestore
   enforcement in the **App Check** console tab before the first production
   deploy.
5. `npm run deploy:functions` / `npm run deploy:rules` / `npm run
   deploy:hosting` (or `npm run deploy` for all three, in that order — changed
   2026-11-17, plan §21 B12: functions first, hosting last) from the
   repo root, with `FIREBASE_PROJECT=<alias>` set to the `.firebaserc` alias
   for this project (`default` for `obc-dance-card`, `dev` for
   `obc-dance-card-dev`). These wrap `firebase --config firebase/firebase.json
   --project <alias> deploy --only ...`; hosting's `predeploy` hook builds
   `@obc/shared` then `web` automatically.
6. Configure email: set `EMAIL_PROVIDER`/`SMTP_HOST` in `.env.<project>` and
   the credentials as Firebase Secrets (`firebase functions:secrets:set
   SMTP_USER`, then `SMTP_PASS`). `SMTP_USER` is a secret, not an env
   variable (plan §21 B12) — remove any `SMTP_USER=` line from `.env*`, or the
   deploy is refused for declaring the name twice. For the zero-cost option, install the
   **Trigger Email from Firestore** extension pointed at the club's Google
   Workspace SMTP.
7. Import members (`importMembers` callable via the admin UI). This creates
   every member as a plain `member` — there is no admin yet to call
   `setMemberRole`. Bootstrap the first admin with a service account instead
   of a manual console edit, so it is repeatable and auditable
   (plan §19; writes a `role_changed` audit-log row with
   `actorMemberId: 'bootstrap-script'`):

   ```sh
   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
     npx tsx firebase/scripts/make-admin.ts --email admin@orewabridgeclub.org.nz --project obc-dance-card
   ```

   The script refuses to run against a `demo-*` project (unless `--allow-demo`
   is passed — only useful for smoke-testing the script itself against the
   emulator) and is idempotent: re-running it against an existing admin
   reports "already an admin" and makes no change. Manage every admin after
   the first one in-app via `setMemberRole`.
8. Import the programme CSVs (`importProgramme`), review, `publishProgramme`.

## Deploying from GitHub Actions (plan §21 B12)

**Status: merges to `main` deploy themselves** (switched on 2026-11-17 after
five clean dispatched production deploys that day; the first deploy from CI
was commit `9c7b8ff` the same morning). Every merge runs the five CI jobs
and then the deploy job, which waits at the `production` environment gate
for a reviewer's click before touching the project. Deploying from a laptop
(`npm run deploy`, same order: functions → rules + indexes → hosting) still
works and is still the fallback.

### How a deploy runs

**Normal path:** merge a PR to `main`. Watch **Actions → CI**; when the five
jobs are green the `deploy` job shows *Waiting* — approve it under *Review
deployments*. Two merges in quick succession queue (the concurrency group
never interleaves deploys to one project).

**Manual path** (rollback, or re-running a deploy): GitHub → **Actions →
CI → Run workflow**, branch `main`, then:

| Input | Value |
|---|---|
| `deploy_project` | `obc-dance-card` (`none` just runs CI) |
| `deploy_ref` | empty to deploy the dispatched commit; a commit SHA or tag to deploy that instead |

All five CI jobs must pass first; a red job means no deploy. Production can
only be dispatched from `main`. The job then authenticates with Workload
Identity Federation (no key, no stored secret), deploys in order, and runs
the smoke test.

### Post-deploy smoke test

`scripts/post-deploy-smoke.mjs` (also `npm run smoke -- --project <id>` from a
laptop) checks that (1) the site root returns 200 with the right title, (2)
`/version.json` reports the commit just deployed (and the shell is served
`Cache-Control: no-cache` — a cacheable shell let a browser keep running a
replaced build for an hour, 2026-11-17), (3) one unauthenticated
call to `requestLoginCode` gets the expected App Check rejection (HTTP 401
`UNAUTHENTICATED`) — proof a functions bundle loaded — and (4) the functions'
own public `version` endpoint reports the same commit (stamped into the
bundle by `scripts/bundle.mjs`), proof the *new* bundle is the one serving.
Any miss fails the job. **There is no automatic rollback.**

### Rolling back

Dispatch again with `deploy_ref` set to the last good commit SHA (the tests
run on `main`'s head; the deploy uses the SHA). The job refuses a
`deploy_ref` that has not been merged to `main` — a rollback target is
always an earlier `main` commit, never a branch (security review T2). Hosting alone can also be
rolled back instantly from the Firebase console's release history.

### One-time setup — done for `obc-dance-card` on 2026-11-17

Recorded so it can be repeated (e.g. for a future dev project) or audited.
Needs Owner on the Google Cloud project and admin on the GitHub repo;
`PROJECT` = `obc-dance-card`, `PROJECT_NUMBER` = `928037350568`. Four things
were needed beyond the original list: enabling `sts.googleapis.com` (the
token exchange); granting the functions runtime account
`roles/secretmanager.secretAccessor` on `SMTP_USER` by hand (the CLI
normally grants that during a deploy, but the deployer may only *view*
secrets — **repeat this for any new secret before its first deploy**);
`roles/iam.serviceAccountUser` for the deployer on
`obc-dance-card@appspot.gserviceaccount.com`; and project-level
`roles/cloudscheduler.admin` for the deployer. A fifth followed on
2026-11-17: `roles/cloudfunctions.admin` in place of
`roles/cloudfunctions.developer`, needed the first time a deploy *creates* a
public HTTP function (plan §21 B12 amendment). The full verified role list is
in plan §21 B12.

If a dispatched deploy fails at **Deploy functions** with *"Missing required
permission … cloudfunctions.functions.setIamPolicy … to deploy new HTTPS
functions"*, nothing was deployed (the CLI checks before uploading); the
deployer's role list has drifted from the plan — compare with
`gcloud projects get-iam-policy PROJECT --flatten='bindings[].members'
--filter='bindings.members:obc-deployer@' --format='value(bindings.role)'`.

**A dispatched run scans the whole git history for secrets** (a push or PR
scans only its new commits), so `.gitleaks.toml` allowlists the public web
config `web/.env.production`. The CI action pins gitleaks 8.24.3 — test any
change to that file against that version.

1. **Secrets** (from a trusted machine): `firebase functions:secrets:set
   SMTP_USER --project PROJECT`; confirm `SMTP_PASS` and `LOGIN_CODE_PEPPER`
   exist (`firebase functions:secrets:access NAME --project PROJECT`).
2. **Commit the project's config** as `firebase/functions/.env.PROJECT`
   (non-secret values only — the job refuses to run without it, and refuses a
   file that declares a secret's name).
3. **Identity pool and provider:**
   ```sh
   gcloud iam workload-identity-pools create github --project PROJECT \
     --location global --display-name "GitHub Actions"
   gcloud iam workload-identity-pools providers create-oidc github \
     --project PROJECT --location global --workload-identity-pool github \
     --issuer-uri https://token.actions.githubusercontent.com \
     --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
     --attribute-condition "assertion.repository == 'nrhodes/obc-dance-card'"
   ```
   For production, tighten the condition to
   `assertion.repository == 'nrhodes/obc-dance-card' && assertion.ref == 'refs/heads/main'`.
4. **Deployer service account** `obc-deployer@PROJECT.iam.gserviceaccount.com`
   with the roles listed in plan §21 B12 ("Deployer service account"), and
   allow the repository to impersonate it:
   ```sh
   gcloud iam service-accounts create obc-deployer --project PROJECT
   gcloud iam service-accounts add-iam-policy-binding \
     obc-deployer@PROJECT.iam.gserviceaccount.com --project PROJECT \
     --role roles/iam.workloadIdentityUser \
     --member "principalSet://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/nrhodes/obc-dance-card"
   ```
   Tune the role list against the dev project: dispatch, add exactly the role
   each failure names, and record the final list in the plan.
5. **GitHub Environment** `production` under repo
   Settings → Environments, with two *variables* (not secrets):
   `GCP_WORKLOAD_IDENTITY_PROVIDER` =
   `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github`
   and `GCP_DEPLOYER_SERVICE_ACCOUNT` =
   `obc-deployer@PROJECT.iam.gserviceaccount.com`. On `production`, add
   yourself as a **required reviewer** so each deploy waits for a click.
6. **Dry run:** with no dev project, the dry run is a dispatched deploy to
   `obc-dance-card`; check the smoke test and the cold-start
   `app_check_enforced` / `email_sent provider=smtp` log lines.
7. **Switch on deploy-on-merge:** extend the `deploy` job's `if:` as its
   header comment describes. From then on, "deploy" means "merge to `main`".

## Stage 1b cutover: moving the data under `clubs/orewa` (plan §21 B14.8)

**What changes.** The build that contains this section reads and writes the per-club
layout (`clubs/orewa/…`, `userPrivate`, `users`) and its rules deny the old top-level
collections. The data must be copied across around the same moment that build goes
live. **Never deploy that build without running the copy: the app would open onto
empty collections and nobody could sign in.** Merging its PR starts the deploy, so
the PR stays unmerged until step 4 below.

**The tool.** `firebase/scripts/migrate-to-clubs.ts` (logic and exact semantics in
`firebase/functions/src/migration/toClubs.ts`). It only ever copies: the old
documents are never modified or deleted. It needs a service account key with
**Cloud Datastore User**, and `--project` must match the key.

| Run | Writes? | What it does |
|---|---|---|
| *(no flag)* | no | Dry run: a table of what would be copied |
| `--execute` | yes | Copies anything missing or changed on the old side since the last run; never overwrites a document the new build has since changed |
| `--verify` | no | Exits 1 unless every old document has an up-to-date copy and `users/{uid}.clubIds` agrees with each membership |
| `--close` | one field | Declares the migration finished; `--execute` is refused from then on |

```sh
M="npx tsx firebase/scripts/migrate-to-clubs.ts --project obc-dance-card"
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json
```

### Before the day

1. The stage-1b PR is reviewed and green but **not merged**.
2. Confirm a recent scheduled backup exists (`gcloud firestore backups list`, see
   "Backups and disaster recovery"). The copy never touches the old data, so this
   is belt and braces.
3. Run `$M` (dry run) once to see the counts and confirm the key works.
4. Pick a quiet time. Avoid 03:00–04:00 and 08:00 NZ, when the scheduled jobs
   (integrity sweep, purge, reminders) write and delete documents.

### Cutover (allow 30 minutes; the gap between steps 2 and 5 should be as short as the deploy allows)

1. `$M` — dry run; sanity-check the table.
2. `$M --execute` — first copy. The live app is still the old build and is
   unaffected.
3. `$M --verify` — must print `OK`.
4. Merge the PR. When CI's tests finish, approve the `production` deploy. It
   deploys functions, then rules, then hosting, then smoke-tests.
   During those few minutes a browser tab on the old build may show stale data
   and then "can't load" until it reloads; the app's updater prompts for that.
5. As soon as the deploy job is green: `$M --execute` again. This catches
   anything the old build wrote between step 2 and the deploy. Expect a handful
   of `refreshed` / `created` rows, or none.
6. `$M --verify` — must print `OK`.
7. By hand, on the live site: sign in with an email code; open your card;
   make and cancel a booking; open Admin → Members (the table should list
   everyone) and Admin → Integrity (run the sweep; it should be clean).
8. `$M --close`. It refuses unless verify is clean.

### If something is wrong

- **Before step 8, and before members have used the new build for real:**
  roll back by dispatching the deploy workflow with `deploy_ref` set to the
  last commit before the stage-1b merge ("Rolling back", above). The old build
  reads the old collections, which are untouched. Fix, then start again from
  step 1 — the copy is safe to repeat.
- **After members have been writing to the new build:** those changes exist
  only under `clubs/orewa`. Rolling back would lose them, and there is no
  reverse-copy script. Prefer fixing forward. This is why steps 5–8 follow
  the deploy immediately and step 7 is done by you, not left for members to
  discover.
- **Do not run `--execute` after step 8**, and the tool will not let you: once
  the new build is live it also deletes documents (a removed visitor, a purged
  invite), and a later copy would bring them back from the old side.

### Afterwards: stage 1c, deleting the old collections

The old top-level collections (`members`, `memberPrivate`, `entries`, `invites`,
`teams`, `visitors`, `programmes`, `auditLog`, `imports`, `integrity`) have been
unread and unwritten since the cutover. They are no use for rollback once members
have used the new build, and they are a stale second copy of members' personal
data, so they are deleted:

```sh
D="npx tsx firebase/scripts/delete-legacy-collections.ts --project obc-dance-card"
$D                                        # counts only; deletes nothing
$D --execute --confirm obc-dance-card     # deletes
```

- It refuses unless the migration was closed (`migrate-to-clubs.ts --close`).
- It deletes exactly those collections and nothing under `clubs/`, `users` or
  `userPrivate`.
- It cannot be undone except from a Firestore backup. Confirm a recent scheduled
  backup exists first ("Backups and disaster recovery").
- Afterwards `migrate-to-clubs.ts --verify` has nothing to compare and is no
  longer meaningful.

`make-admin.ts` and `provision-review-cohort.ts` use the new layout.
`backfill-cohort.ts` and `backfill-member-emails.ts` targeted the old one and
refuse to run.

## Platform admin and club management (plan §21 B14.3)

A **platform admin** creates and suspends clubs and decides who administers them,
from the **Platform** area of the web app (More → Platform). It is a separate thing
from being a club's admin, and it gives no access inside a club: to manage a
club's members or programme, a platform admin appoints themselves one of its
admins there, after which the club appears in their club switcher.

**Granting it** is done only by script. No callable can create a platform admin.

```sh
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json   # Cloud Datastore User
npx tsx firebase/scripts/make-platform-admin.ts --project obc-dance-card --email <sign-in email>
npx tsx firebase/scripts/make-platform-admin.ts --project obc-dance-card --email <sign-in email> --revoke
```

The person must already be an active member of some club (that is what lets them
sign in). They see the Platform link after refreshing.

**What the Platform area does** (callables `listClubs`, `createClub`, `updateClub`,
`setClubAdmin`; each is recorded in the server-only `platformAuditLog`):

- **Create a club.** Name, short name, and an id. The id is a lower-case slug,
  appears in paths and web addresses, and can never be changed.
- **Add an admin** by sign-in email. If the person already uses the system that is
  enough: a membership of the club is created for them, named from one they already
  hold. For someone new, give their name and an account is created. They are
  notified. A new club has no members until its first admin is added.
- **Remove an admin.** They stay a member. A club is never left with no active
  admin, so appoint the replacement first.
- **Rename** a club (name and short name; not the id).
- **Suspend / reactivate.** A suspended club is refused by every callable and its
  memberships stop counting towards sign-in, so members who belong to no other club
  cannot sign in. Nothing is deleted. You cannot suspend the only club you yourself
  are active in — that would lock you out of the screen that undoes it.

Setting up a real second club is then: create it, add its admin, and they import
their members and programme from Admin as Orewa's admins do.


**Names (plan §21 B14.8 stage 3).** Nothing in the code names a particular club.
A club's name comes from its record, so renaming it in the Platform area changes
its emails, notifications and calendar feed within a minute. The product itself is
"Bridge Programme" (`PRODUCT_NAME`, `shared/src/brand.ts`): that is what the page
title, the installed app and anything sent to a person in more than one club say.

**Contact email.** Each club can have a contact address (Platform → Rename). It is
the address a visitor is told to write to if they want their details removed. A
club with none gets wording that says to ask the member who signed them up. The
original club falls back to the old `CLUB_CONTACT_EMAIL` setting until one is set
on its record — set it, so the setting can be retired.

**Address.** Each club can also have a one-line address (Platform → Rename). When
set, the location of every session in members' calendar feeds is "club name,
address", which lets calendar apps show a map and travel time. Feeds pick it up
within about five minutes (the feed's cache time).

**Web addresses.** The sign-in page names a club when it knows which one. Each
club can list its own addresses for the site (Platform → Rename → "Web
addresses", hosts only, e.g. `obc-dance-card.web.app`); someone who arrives at
one sees that club's name before signing in. A host can belong to one club only.
Each club also has its own sign-in page at `/c/{club id}`, which names the
club at any address; that is the link to give a club's members. The change shows within about a minute (the server's
club-list cache). **After deploying this for the first time, set Orewa's web
address to the current site host**, or a new visitor there sees the product's
name alone.

**The site's own domain.** The public address is `bridgeprogramme.nz` (registered
at Squarespace, December 2026), connected to Firebase Hosting as a custom domain:
an A record and a `hosting-site=` TXT record on the bare domain, both given by
the Firebase console (Hosting → Add custom domain). The host field at Squarespace
is `@`; typing the domain there creates `bridgeprogramme.nz.bridgeprogramme.nz`.
Squarespace's default A, CNAME and HTTPS records must be removed first. The
domain is also listed in Firebase Auth's authorised domains and in the reCAPTCHA
Enterprise key's domain list (Google Cloud console → Security → reCAPTCHA);
without those two, the page loads but sign-in is refused. `WEB_APP_BASE_URL`
(`firebase/functions/.env.obc-dance-card`) is the address the server hands out
in calendar links, and the deploy's second smoke test checks it.
`obc-dance-card.web.app` keeps working: calendar subscriptions and home-screen
installs made there are not affected, but a sign-in is per address, so a member
who moves to the new address signs in once more. The bare domain is
left unclaimed by any club (the neutral front door); Orewa's members are given
`bridgeprogramme.nz/c/orewa` (Neil, 2026-12-11), which is what the manual prints. `bridgeprogramme.co.nz` and
`bridgeprogramme.com` only redirect to the main address.

## Test club (plan §21 B14)

A second club with fake data, for exercising the multi-club work before a real
second club exists. `firebase/scripts/provision-test-club.ts` creates
`clubs/testclub` ("TestClub"), copies Orewa's programme for one year into it,
makes one existing person its admin, and creates fake members
(`test01@testclub.example.test` …, named "Alice TEST01" …) who sign in with a
shared password. It is an ordinary club: nothing in the app special-cases it.

```sh
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json   # Cloud Datastore User + Firebase Authentication Admin
export TEST_CLUB_PASSWORD='…'                             # at least 8 characters
T="npx tsx firebase/scripts/provision-test-club.ts --project obc-dance-card --admin-email <your login email>"
$T              # prints what it would do; writes nothing
$T --execute    # creates it
```

- **The build that understands a second club must be deployed first.** Before it,
  the server refuses any club but Orewa and the web app has no club switcher.
- **The password is shared, and this repository is public.** It comes from the
  environment so it is never committed or left in shell history. Anyone who
  learns it can sign in as a fake member and read the test club, including its
  member directory, which lists the admin's name and login email (never a
  phone number). Nothing outside the test club is readable that way.
- Fake members cannot receive email (the domain does not exist) and have every
  notification channel off. They can only sign in with the password.
- Re-running is safe: nothing is duplicated, an existing programme is not
  overwritten, and every fake member's password is reset to the one given.
- **To switch it off:** set `status: 'suspended'` on `clubs/testclub` in the
  console. The server then refuses it and its memberships stop counting towards
  sign-in, so the fake accounts cannot get in. There is no delete script yet.
- The admin belongs to both clubs, so they get the club switcher in the header.

## App-Store-review cohort partition (decided 2026-09-05, plan §2/§8.1)

**Deployment order — read this before deploying the cohort partition to an
existing project.** `firestore.rules`' `members`/`entries`/`teams` reads now
require `resource.data.cohort` to exist and match the caller's own — a doc
still missing that field compares `undefined == 'club'` and fails closed.
The order MUST be:

1. Deploy functions first (`npm run deploy:functions`) — every callable that
   writes a member/entry/team doc now stamps `cohort` server-side, so new
   writes are safe as soon as this lands, even before the backfill/rules
   steps below.
2. Run `firebase/scripts/backfill-cohort.ts` against the target project —
   stamps `cohort: 'club'` onto every pre-existing `members`/`entries`/`teams`
   doc (safe: a pre-partition project has no `review` members, so every
   existing doc is unambiguously `'club'`):
   ```sh
   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
     npx tsx firebase/scripts/backfill-cohort.ts --project obc-dance-card
   ```
   Run with `--dry-run` first to preview counts. Idempotent — safe to re-run.
3. **Only then** deploy `firestore.rules` (`npm run deploy:rules`). Deploying
   the rules before steps 1–2 have completed would deny every non-admin,
   non-self read of any doc still missing `cohort`.
4. **iOS handoff** (do not skip): the native app talks to Firestore directly
   (no callable-shaped REST layer to gate this centrally), and
   `ios/OBCDanceCard/App/Stores.swift` has two queries that read the same
   collections the new rules now scope by cohort but do **not** filter on it:
   - `MembersStore` (~line 220): `db.collection(Paths.members).whereField("active", isEqualTo: true)`
   - `TeamsStore` (~line 465): `db.collection(Paths.teams).whereField("status", in: [...])`
   Both will start failing outright (`permission-denied`) for a non-admin
   the moment the rules deploy, because Firestore requires a security rule to
   be provable from the query's own `where()` clauses — an unfiltered query
   cannot be proven safe once the rule depends on `resource.data.cohort`. The
   fix mirrors what `web/src/members/MembersDirectoryProvider.tsx` and
   `web/src/teams/TeamsProvider.tsx` already do: add
   `.whereField("cohort", isEqualTo: <the signed-in member's own cohort>)` to
   both queries, sourced from the already-subscribed own-member doc. (The
   third cohort-scoped collection, `entries`, is untouched on iOS — its one
   query there, `EntriesStore` ~line 576, is already `memberId == uid`
   ownership-scoped, which the rules' ownership disjunct keeps working with
   no cohort filter at all — same reasoning as web's `useMyEntries`.) Ship
   this iOS change (or at minimum confirm iOS has no App-Store-review build
   in flight) **before** step 3, or those two screens go blank for every
   signed-in member on the App Store build until the next release.
5. Provision the review accounts an Apple reviewer will actually use:
   ```sh
   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
     npx tsx firebase/scripts/provision-review-cohort.ts \
       --project obc-dance-card --domain reviewer.orewabridgeclub.org.nz \
       --password <a strong password, chosen fresh each window — never reused, never committed>
   ```
   Idempotent (re-running updates password/active state). Hand the reviewer
   the printed `reviewer1@...`/`reviewer2@...` emails and the password you
   just typed — nothing else records it.
6. **Outside a review window**, deactivate the whole cohort (never deletes —
   same "keep the row, flip active" convention as `deactivateMember`):
   ```sh
   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
     npx tsx firebase/scripts/provision-review-cohort.ts --project obc-dance-card --deactivate
   ```
   Re-running step 5 (without `--deactivate`) reactivates and re-provisions
   for the next window.

## Deploy notes learned on the first production deploy (2026-08-30)

- **Functions are deployed as an esbuild bundle.** `firebase.json` points
  `functions.source` at `firebase/functions-deploy/`, generated by the predeploy
  hook (`npm --prefix functions run bundle`). Cloud Build cannot install the
  workspace package `@obc/shared` (npm E404), so it is inlined. Never edit
  `functions-deploy/` by hand; it is gitignored and rebuilt on every deploy and
  by `npm run emulators`.
- **Secrets must not appear in any `.env*` file**, even as empty keys — Cloud Run
  rejects a plain env var that overlaps a bound secret ("Secret environment
  variable overlaps non secret environment variable").
- **Single-field composite indexes are rejected** by production Firestore (the
  emulator accepts them). `firestore.indexes.json` must only contain multi-field
  indexes.
- **Public invoker on HTTPS functions.** If the CLI's IAM step fails on a brand-new
  project (service agents not yet propagated), the callables deploy but return
  Cloud Run's HTML 403. Re-running the deploy fixes newly *created* functions
  only; for the rest, grant `roles/run.invoker` to `allUsers` on each callable and
  blocking function (Cloud Run console → service → Security → "Allow
  unauthenticated", or the Cloud Run API). Triggers and scheduled jobs stay
  private. `icalFeed` (plan §21 B1) needs this too — it's a plain HTTP
  `onRequest` function, not a callable, but the same Cloud Run "no public
  invoker yet" failure mode applies to it identically; the orchestrator
  applies this grant post-deploy alongside the callables.
- **Custom-token sign-in needs two extra grants** that no deploy step applies:
  enable the **IAM Service Account Credentials API** (`iamcredentials.googleapis.com`),
  and grant `roles/iam.serviceAccountTokenCreator` to the functions' runtime
  service account (`<project-number>-compute@developer.gserviceaccount.com`)
  **on itself** (a service-account-level binding, not project-level). Without
  them `verifyLoginCode` fails at `createCustomToken` with
  "Permission 'iam.serviceAccounts.signBlob' denied" and members see
  "Something went wrong" after entering a correct code.
- **Hosting `public` must live inside `firebase/`**: the predeploy copies
  `web/dist` to `firebase/web-dist/` (gitignored).

## Local development

```sh
npm install
npm run build -w @obc/shared          # once, and after changing shared types
npm run emulators                      # Firestore + Auth + Functions + UI
npm run seed -w @obc/functions         # sample data
npm run dev -w web
```

Java 11+ must be on PATH for the emulator suite (`mise use -g java@temurin-21`
or the distro package).

## Cost watch

- Firebase itself should stay at $0 at club scale; the budget alert is the
  backstop.
- `maxInstances` for functions is pinned low in `src/index.ts`.
- The only recurring cost is transactional email if it exceeds the provider free
  tier; the Workspace-SMTP route avoids it.

## Common tasks

- **Add/adjust an admin:** `setMemberRole` callable (admin-only), used from the
  admin UI once at least one admin exists. For the very first admin on a new
  project (no admin exists yet to call it), use
  `firebase/scripts/make-admin.ts` — see step 7 above. Never set `role`
  directly in the Firestore console: rules deny all client writes to
  `members` regardless of who is signed in, so a console edit would only be
  possible via the project owner's Firestore *admin* access (bypassing rules
  entirely) and would skip the refresh-token revocation and audit-log entry
  the callable/script both do.
- **A member changed email:** update the row and re-run `importMembers`; the old
  address stops working, the new one starts. Their card is keyed on uid, so it
  survives if the uid is unchanged — for an email change, the member re-links on
  next login. (Detailed procedure TBD in Phase 1.)
- **Members inviting members (plan §21 B15.1):** off for every club until one
  of its admins turns it on at Admin → Members → Waiting to join (the server
  refuses while the club has no web address: set `hostnames` or rely on
  `WEB_APP_BASE_URL`). `memberInvitationsNightly` (03:45 NZ) closes invitations
  past their 30 days, reminds admins at 7 and 21 days about accepted ones, scrubs
  name and address from invitations closed 30 days ago, and deletes spent
  tickets; it logs one `member_invitations_nightly` line with counts. To stop a
  particular address being emailed invitations, the person uses "Don't email me
  invitations again" when declining; that writes `emailSuppressions/{hash}`,
  which only functions read. There is no un-suppress screen: delete that
  document if someone asks to be invitable again.
- **Email provider (plan §21 B14.7).** `EMAIL_PROVIDER` in
  `firebase/functions/.env.<project>` chooses `postmark` or `smtp`; both sets of
  credentials stay in Secret Manager so either can be selected by a config
  change and a deploy. Postmark's server token is the `EMAIL_PROVIDER_KEY`
  secret. If mail stops: look for `email_send_failed` (Postmark; `errorCode` 10
  is a bad token, 406 an address Postmark has deactivated after a bounce) or
  `EAUTH` (SMTP: the relay refused the login, which is what happened on
  2026-12-11 when Google revoked the Gmail app password) in the function logs.
  The quickest recovery is to fix the secret; the next is to switch
  `EMAIL_PROVIDER` to the other one.
- **Changing a secret deploys.** `firebase functions:secrets:set NAME` offers to
  redeploy every function that binds the secret, straight from the machine it
  is run on. That is the one path to production that does not pass the
  `production` approval in GitHub. It changes no code, only the secret's
  version, but know that it happens. It also prompts for the value, so it must
  be run in a real terminal.
- **Suspected split pairing:** run `runPairingSweep` (below) — it reports and
  optionally repairs one-sided/mismatched entries and I9 team mismatches, and
  writes to `auditLog`.

## Last-admin guard

`setMemberRole` and `deactivateMember` both refuse an action that would leave
the club with **zero active admins** — whether the caller is demoting/
deactivating themselves or someone else. The check counts every
`members` doc with `role == 'admin' && active == true`, excluding the target
of the action; if that count is zero, the call fails with
`failed-precondition`. To hand off to a successor admin, always **promote the
new admin first**, then demote/deactivate the outgoing one — never the other
way round, or the second step will be refused. There is no override for this
guard (not even `force`); the only way around it from ops is the console
script noted in plan §19 (`firebase/scripts/make-admin.ts`), used sparingly
and always followed by an audit-log review.

## Member erasure (`eraseMember`)

Per the NZ Privacy Act 2020 purpose-limitation principle (plan §8.1 "Privacy
law"), a departed member's personal data can be scrubbed on request, but only
once retention needs are clearly past:

1. `deactivateMember` first (this also frees future pairings/teams and
   expires their pending invites). Note the date — `deactivatedAt` is stamped
   automatically on the member doc.
2. Wait **at least 30 days** from `deactivatedAt`. `eraseMember` refuses
   (`failed-precondition`) before that, and also refuses if the member is
   still active or if `deactivatedAt` was never recorded (an old member
   deactivated before this field existed needs a manual
   `deactivatedAt` backfill, or simply `reactivateMember` +
   `deactivateMember` again to stamp a fresh one).
3. Call `eraseMember({ memberId, confirmName })` where `confirmName` must
   equal the member's **current** `"${firstName} ${lastName}"` exactly — this
   is a confirmation step, not a lookup, so double-check the name shown in
   the admin UI immediately before calling.
4. What it does: `members/{uid}` → name → "Former Member", phone cleared,
   `erasedAt` stamped; `memberPrivate/{uid}` → email replaced with
   `erased-{uid}@erased.invalid`, devices/prefs reset; every `visitors` doc
   they created is deleted; every entry (any date, including history) whose
   `partner`/`substitute`/`partnerSubstitute` names them has that
   denormalised name replaced with "Former member" (the `memberId` is kept —
   card history is never deleted); every `teams.members[]` ref naming them is
   renamed the same way; their notifications are deleted; the Firebase Auth
   account is deleted outright. `auditLog` rows are **not** touched — they
   retain the uid for the full 2-year retention window (plan §8.1), and the
   `member_erased` audit entry itself carries no PII in `before`/`after`.
5. This is irreversible (the Auth account is gone, so the member can never
   sign in again under that identity even if re-imported later — a
   re-import creates a **new** uid).

## Integrity sweep (`runPairingSweep` / `verifyPairingConsistency`)

- **Scheduled:** `verifyPairingConsistency` runs nightly at 03:00
  `Pacific/Auckland`. It checks every entry dated today-or-later
  (`validatePairingGroup`, grouped by session) and every non-disbanded team
  with a future session (`validateTeamGroup`), and writes a report to
  `integrity/{runId}` (server-only; not readable by clients, not even
  admins — there is deliberately no `listIntegrityRuns` callable in this
  phase, only the Cloud Functions log line `pairing_sweep_done` and, when a
  repair fires, an `auditLog` row per repaired document).
- **Repair flag:** the scheduled job only *repairs* when the function's
  environment has `PAIRING_SWEEP_REPAIR=true` set (Secret Manager / function
  config — **not** committed to `.env.example`). Leave it unset (or `false`)
  in normal operation so the nightly job is detect-and-log only; flip it on
  temporarily via `firebase functions:config:set` / the Console's env var
  editor for a deployment cycle if a known corruption needs the automated fix
  applied club-wide, then flip it back off.
- **On-demand / manual repair:** an admin can call the deployed
  `runPairingSweep` callable directly (`{ repair: true }`) from the admin UI
  or `curl`/console at any time — this does not depend on the environment
  flag above (it always does exactly what `repair` says), and every repair it
  makes is audited under the calling admin's uid rather than `'system'`.
- **What gets auto-repaired** (conservative, deterministic; anything else is
  reported only, never touched): a pairing where one side is confirmed with a
  member partner whose mirror is missing, cancelled, or references a
  different `pairingId` → that side is reverted to "looking for a partner"
  and the member is notified; stray substitution fields left on an otherwise
  valid pairing → cleared silently; a team roster member missing their entry
  on a future session → a `confirmed` entry is created for them; a
  non-rostered member's leftover entry on a team session → cancelled.
- **After a repair run**, spot-check `auditLog` for `action == 'pairing_repair'`
  entries from the run's time window before assuming everything is fine —
  the sweep never blocks or crashes on a shape it doesn't recognise, it just
  leaves it in the report for a human to look at.

## Backups and disaster recovery

Plan §8.1 "Backups" / §18 checklist items 11–12. All commands below need the
`gcloud` CLI authenticated against the target project
(`gcloud config set project <projectId>`, or pass `--project` explicitly).

### Daily backups (30-day retention)

```sh
gcloud firestore backups schedules create \
  --database='(default)' \
  --recurrence=daily \
  --retention=30d \
  --project=obc-dance-card
```

Repeat for `obc-dance-card-dev` if the dev project holds anything worth
protecting. List existing schedules with:

```sh
gcloud firestore backups schedules list --database='(default)' --project=obc-dance-card
```

Point-in-time recovery (PITR) is a separate, complementary setting — it lets
you restore to any point in the last 1–7 days rather than only to a daily
snapshot. Enable it once per database if the extra cost (storage for the
change log) is acceptable at club scale:

```sh
gcloud firestore databases update --database='(default)' \
  --point-in-time-recovery --project=obc-dance-card
```

### Restore rehearsal (do this once, in the dev project, before pilot)

Restoring **always creates a new database** — it never overwrites the
source — so this is safe to rehearse without touching live data:

```sh
# 1. List available backups for the dev project.
gcloud firestore backups list --project=obc-dance-card-dev

# 2. Restore the most recent one into a fresh database in the same project.
gcloud firestore databases restore \
  --source-backup=<BACKUP_NAME_FROM_STEP_1> \
  --destination-database='restore-rehearsal' \
  --project=obc-dance-card-dev

# 3. Point a local emulator-free sanity check at it (Firebase console →
#    Firestore → switch database selector to "restore-rehearsal") and spot
#    check a few `members`/`entries` docs look right.

# 4. Clean up — restores are billed like any other database.
gcloud firestore databases delete --database='restore-rehearsal' \
  --project=obc-dance-card-dev
```

Record the date of the last rehearsal in this file (or a note in the team's
tracker) so "restore rehearsed once in the dev project" (checklist item 11)
has a timestamp, not just a checkbox.

### Budget alert

```sh
# Find the billing account linked to the project first:
gcloud billing projects describe obc-dance-card --format='value(billingAccountName)'

gcloud billing budgets create \
  --billing-account=<BILLING_ACCOUNT_ID> \
  --display-name="OBC Dance Card — NZ$5 alert" \
  --budget-amount=5NZD \
  --threshold-rule=percent=0.5 \
  --threshold-rule=percent=1.0 \
  --threshold-rule=percent=1.5 \
  --filter-projects=projects/obc-dance-card
```

This is the console-equivalent of **Billing → Budgets & alerts → Create
budget**, scoped to the one project, alerting at 50/100/150% of NZ$5/month —
comfortably below what club-scale usage should ever reach (see "Cost watch"
above), so any alert firing is a signal something is actually wrong (a
runaway function, a misconfigured `maxInstances`, etc.), not routine.
