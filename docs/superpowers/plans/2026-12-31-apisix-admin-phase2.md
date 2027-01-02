# Gateways administration, phase 2 (console) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the platform console administers the APISIX + Coraza gateways (U2M and M2M) of a zone: routes, access, Coraza, the file and its history, every change by one pull request.

**Architecture:** the backend reads the files of `configuration/gateways/` and the rules (policy and schema) from the opennebula repository, checks and compares a proposal, and opens the pull request; the host stays the gate. The page keeps the edits as a list of operations played over the files of git, and sends whole files. State comes from `gateways` of topology.json.

**Tech Stack:** Backstage backend plugin `cluster` (express, ajv), console plugin (React, MUI), jest.

**Spec:** `2026-12-29-apisix-admin-design.md` sections 3, 4, 5, 7 and 9 (branch apisix-admin-design, PR #198), and the mock-up approved by the owner on 2026-12-31 (~/claude/gateways-mockup).

## Global Constraints

- Only new screens and entries; the one change to an existing page is the button **Administer** in the APISIX rows of Interconnection.
- Texts in English and Spanish; light and dark theme; works at 390 px.
- Pull request titles, bodies and code in English. One pull request changes one gateway (one traffic), never both.
- Only the groups of `console.actions.groups` ask; the rest read. A read-only portal (`platformRefusal`) offers no action.
- A change that lowers the protection has `[lowers the protection]` in the title: a route On → DetectionOnly, a new exception, less paranoia, ClamAV off.
- Without data from Wazuh the page says so, never "0 attacks".
- Texts in git or typed by a user are text, never markup. No secret value in a problem, a log or a pull request.
- The rules are those of `gatewaylib.py`: the cases of `gateway-cases.json` decide; `gateway-policy.json` and the schema are read from the repository, not copied into the code.
- A proposal made over a file that changed meanwhile is refused (the `rev` of each file).
- Tests: one jest file at a time, `systemd-run --user --scope -q -p MemoryMax=2G`. No full tsc, lint or build on this host: CI does it.

## Review Focus

- Two people edit the same file: the second pull request must not silently undo the first (rev check, and a warning when another one is open).
- A file in git that is not valid JSON or was refused by the host: the page still opens and shows the text and the problems.
- A programme with no file yet: the first route or network creates it.
- topology.json older than this feature, or stale: "unknown", never "applied".
- A route edited only in File with fields the form does not know: editing it in the form keeps them.

---

### Task 1: rules in the backend (`packages/backend/src/plugins/gatewayRules.ts`)

Produces `checkFile(text: string, rules: { policy: GatewayPolicy; schema: unknown }, facts?: Facts): string[]` ([] = valid) with `Facts = { domain: string; targets: Record<string, string>; components: string[] }`, and `clashes(files: Record<string, unknown>, maxRoutes?: number): string[]`.

- [ ] Test over every case of `__fixtures__/gateway-cases.json` (copied with its sha256): valid ⇔ `[]`; the first problem names the same place.
- [ ] Port of `load` and `clashes`; ajv for the schemas.

### Task 2: model and state in the backend (`gatewaysModel.ts`, `clusterZone.ts`)

Produces:
- `type GatewayState` in `ZoneView.gateways` (digests, problems per part, reports of the VMs).
- `weakened(before, after): Weakening[]`, `Weakening = { kind: 'mode' | 'paranoia' | 'clamav' | 'exception'; part: string; route?: string; rule?: number }`.
- `gatewayTitle(id, changes: string[], weak)`, `gatewayBody(...)`.
- `withRedirect(yamlText, url): string | undefined` adds an address to `platform.sso.extraRedirectUris`, keeping the comments.

- [ ] Tests of each, including an inherited mode (the programme goes from On to DetectionOnly) and a new part.

### Task 3: endpoints (`gatewaysRouter.ts`, mounted at `/infra/gateways` in `cluster.ts`)

- `GET /` → `{ allowed, writable, domain, gateways: Gateway[] }`; `Gateway = { id, zone, program, traffic, programmes: { name, target? }[], parts: Record<string, { rev, text }>, state?, stale }`. A gateway exists when the zone view has its APISIX VM or git has its directory.
- `POST /check` `{ id, files }` → `{ problems: Record<part, string[]>, weak: Weakening[] }`.
- `POST /` `{ id, files, base, why, changes, logins: { app, host }[] }` → `{ pull, loginPulls }`; 409 when a `rev` differs.
- `GET /:id/history` → `{ versions: { sha, at, title, pull? }[] }`; `GET /:id/history/:sha` → `{ files }`.
- `GET /:id/detections?days=1|7` → `{ known: false, why } | { known: true, rows: { part, route, rule, target, message, count, blocked, clients }[] }`.

- [ ] supertest with fake repositories: who may ask, refused file, rev conflict, title marked, login pull request, body limit.

### Task 4: model of the page (`plugins/console/src/gateways.ts`)

Operations `route`, `route-del`, `source-add`, `source-del`, `waf`, `mode`, `exception-add`, `exception-del`, `file`, `restore`; `play(files, ops)`, `lineDiff(a, b)`, `effectiveMode`, form checks. A route edited keeps the fields it does not know.

### Task 5: list, frame of a gateway and the draft (`components/gateways/`)

`GatewaysPage` (`/infrastructure/gateways`), `GatewayPage` (`/infrastructure/gateways/:id?tab=`): header with U2M | M2M and programme, git → published → applied, tabs, `PendingChanges`, the change in preparation (kept in sessionStorage per gateway), review and ask. Nav entry `nav.gateways`, icon, help, button in Interconnection.

### Task 6: Routes and Access, with their forms

### Task 7: Coraza (mode per route, preview before On, detections, exceptions, policy), File and History

### Task 8: detections from Wazuh

Backend reader of the indexer with a read-only account (`console.gateways.wazuh.<zone>`: url, user, password, CA); without it `known: false`. The account and the wiring are a pull request of refresquito-services (wazuh-oneke, cnoe-oneke), tested when nato/sirtap is on again.

### Task 9: whole review, screenshots at 1440 and 390 in both languages and themes, draft pull request
