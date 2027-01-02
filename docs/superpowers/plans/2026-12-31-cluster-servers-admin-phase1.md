# Cluster servers administration, phase 1 (state + jump) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The console of each cluster shows the state of its jump, backup and core servers, also when they do not exist or have no data, and the platform portal changes the operators and networks of a jump server by pull request.

**Architecture:** Pure functions decide the situation of each server and whether a change was delivered; one page renders them for one programme, on two routes. The backend gets one new write, `POST /infra/servers/jump`, that rewrites the existing request file. The host only adds the fingerprints of the operator keys to what it publishes.

**Tech Stack:** React 18, MUI, Backstage backend router, Jest; Python 3 standard library and unittest on the host. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-31-cluster-servers-admin-design.md`, sections 1-3 (jump), 5, 5b, 6 (phase 1), 7.

## Global Constraints

- Every change is a pull request; nothing in the console writes to a server.
- The forms work only in the platform portal. A portal with `console.platformRepoReadOnly` shows the state and says where to ask.
- A missing figure is "—" or "no data", never 0 and never green. "State unknown" is never shown as "not created".
- The word for the jump is **delivered**, not "applied".
- Existing screens do not change: new page, new routes, new menu entries only.
- Every text in English and Spanish (`{ en, es }`); no nested ternaries (lint).
- Public keys are shown as fingerprints; no key in an error, a log or the text of the pull request outside the diff.
- One jest at a time, only the files of the task, under `systemd-run --user --scope -p MemoryMax=2G`. Full `tsc`, lint and build run in CI.
- Nothing is pushed, merged or deployed without the user's OK.

## Review Focus

1. The host stopped publishing hours ago: the page says "state unknown" with the date of the last data, not "running" (Task 3).
2. Two people edit the jump at once: the second is refused and told to reload, no change is lost in silence (Task 2).
3. A change that would remove every operator or every network: refused, nobody is locked out (Task 2, 5).
4. An operator keeps the name and changes the key: seen as not delivered until the fingerprint matches; with a host too old to publish fingerprints, "cannot be checked" (Task 3).
5. A jump server made by hand, with no file: no form filled with half the data; Take over asks for each key and compares it (Task 2, 5).

---

### Task 1: The host publishes the fingerprints of the operator keys

Repository `opennebula`, own worktree and branch `jump-operator-fingerprints` from `origin/main`.

**Files:** Modify `configuration/jump.py` (`view`, beside `operator_names`), `configuration/servers/README.md` (one line); test `configuration/test_jump.py`.

**Interfaces — Produces:** in the view of a jump server, `"operator_keys": [{"name": str, "fingerprint": "SHA256:…"}]`; `operator_keys(x) -> list[dict]` in `jump.py`. `operators` stays as it is.

- [ ] **Step 1: Failing test** in class `Fingerprint` (`KEYS["ed_fp"]` is what `ssh-keygen -lf` printed):

```python
def test_operator_keys(self):
    x = ET.fromstring(f"<VM><USER_TEMPLATE><JUMP_OPERATORS_B64>{J.operators_b64([op('ana')])}</JUMP_OPERATORS_B64></USER_TEMPLATE></VM>")
    self.assertEqual(J.operator_keys(x), [{"name": "ana", "fingerprint": KEYS["ed_fp"]}])
    self.assertNotIn(KEYS["ed"].split()[1], json.dumps(J.operator_keys(x)))

def test_operator_keys_of_a_broken_attribute(self):
    self.assertEqual(J.operator_keys(ET.fromstring("<VM><USER_TEMPLATE><JUMP_OPERATORS_B64>%%</JUMP_OPERATORS_B64></USER_TEMPLATE></VM>")), [])
```

- [ ] **Step 2:** `python3 -I configuration/test_jump.py` → fails with "no attribute 'operator_keys'".
- [ ] **Step 3:** Implement `operator_keys(x)` with the same tolerance as `operator_names`, using `fingerprint()`; an entry whose key gives `""` keeps its name with `"fingerprint": ""`. Add it to the dict `view()` returns.
- [ ] **Step 4:** The same command passes, and so does every other `configuration/test_*.py`.
- [ ] **Step 5:** Commit `jump: publish the fingerprints of the operator keys`.

### Task 2: The backend rewrites the file of a jump server

**Files:** Create `packages/backend/src/plugins/jumpLists.ts`, `jumpLists.test.ts`; modify `clusterServers.ts` (`ServerFile` operators gain optional `fingerprint`), `clusterZone.ts` (type and mapping at 56 and 232), `cluster.ts` (`/infra`, new route after `/infra/servers`, comment of the routes at 110-140).

**Interfaces — Produces:**

```ts
// jumpLists.ts
export type JumpChange = { zone: string; program: string; admin_cidrs?: unknown; operators?: unknown; base: string };
export const jumpSetSlug = (zone: string, program: string) => `serverset-${zone}-${program}-jump`;
export function keyFingerprint(line: string): string;                       // "SHA256:…" as ssh-keygen -l, "" if not a key
export function withFingerprints(files: ServerFile[]): ServerFile[];        // adds operators[].fingerprint
export function changeJump(view: ZoneView, files: ServerFile[], pulls: Array<Pick<ConsolePull, 'branch'>>, req: JumpChange, user: string): ServerFile | string; // the new file, or why not
export function jumpPullText(before: ServerFile | undefined, after: ServerFile): string;
// clusterZone.ts, ClusterServer
operatorKeys?: Array<{ name: string; fingerprint: string }>;                // from operator_keys
// GET /infra gains
writable: boolean;                                                          // no platformRefusal
// POST /infra/servers/jump  { zone, program, admin_cidrs: JSON text, operators: JSON text, base }  → { message, pull }
```

`base` is the git `sha` of the file the form was filled from (a hand edit does not renew `requested_at`), `""` when there was no file (Take over). `changeJump` keeps every other key of the file and sets `requested_by` and `requested_at`. The file written never carries `fingerprint`.

- [ ] **Step 1: Failing tests** in `jumpLists.test.ts`. Use a view like the one of `clusterServers.test.ts` with a jump server in `nato/sirtap` (2 vCPU, 2048 MB, data disk 10 GB, `operatorKeys` of ana and luis). One test each, asserting the exact refusal:

| Case | Result |
|---|---|
| a new network, same operators | the file with the new `admin_cidrs`, same `cpu`, `memory_mb`, `data_gb`, and `requested_at` renewed |
| no jump server and no file | `There is no jump server in nato/cistest: create it first.` |
| file, but no VM yet | `The jump server of nato/sirtap is not created yet: change it when it runs.` |
| file with `delete: true` | `The deletion of the jump server of nato/sirtap is already asked.` |
| open pull request whose branch starts with `console/serverset-nato-sirtap-jump-` | `There is already a change of the jump server of nato/sirtap waiting: finish or cancel it first.` |
| `base` differs from the file | `Somebody changed the jump server of nato/sirtap meanwhile: reload the page.` |
| `operators: []`, `admin_cidrs: []`, a `/16`, a private key as `ssh_key` | the message of `jumpListErrors`, and never the text of the key |
| both lists the same as in the file (any order) | `Nothing changes in the jump server of nato/sirtap.` |
| no file, `base: ''`, keys with the fingerprints of the host | a complete file with the sizes of the VM |
| no file, a key of ana with another fingerprint | `The key of ana is not the one the jump server has now: take it over as it is, and change it afterwards.` |
| no file, an operator of the host left out | `luis is an operator now and is missing: take it over as it is, and change it afterwards.` |
| no file, host without `operatorKeys` | `The host does not publish the fingerprints of the keys yet: update its tooling first.` |

  Also: `keyFingerprint` equals `ssh-keygen -lf` for a fixed ed25519 key written in the test; `jumpPullText` lists added and removed names and networks, says `key changed` for a changed key, contains the fingerprint and not the key, and ends with "Once merged, the host delivers it within 5 minutes and the server reads it within 1 minute, without a restart. The sessions of a removed operator end."
- [ ] **Step 2:** `yarn backstage-cli package test --watchAll=false jumpLists` in `packages/backend` → fails, module not found.
- [ ] **Step 3:** Implement `jumpLists.ts` (use `jumpListErrors` and `hasPull`; compare networks through `ipv4Network`).
- [ ] **Step 4:** Add the mapping, `writable`, `withFingerprints` in `/infra`, and the route with `adminAction('/infra/servers/jump', 'change jump servers', …)`, title `console: change the jump server of <zone>/<program>`.
- [ ] **Step 5:** The new tests and `clusterServers clusterZone` pass.
- [ ] **Step 6:** Commit `Backend: change the lists of a jump server by pull request`.

### Task 3: What the page must say: situations and delivery

**Files:** Create `plugins/console/src/clusterServersAdmin.ts`, `clusterServersAdmin.test.ts`; modify `zone.ts` (`operatorKeys`, `fingerprint`, `writable`, and `pullKind`: `serverset-` → `Change cluster server`).

**Interfaces — Produces:**

```ts
export type Situation = 'unknown' | 'absent' | 'asked' | 'creating' | 'failed' | 'deleted-kept' | 'off' | 'starting' | 'running';
export type AdminServer = { kind: 'jump' | 'backup' | 'core'; situation: Situation; server?: ClusterServer; pull?: ConsolePull; detail?: string; openSteps: HandStep[]; keptDisks: ServerDisk[]; byHand: boolean };
export const STALE_MIN = 15;
export function adminServers(view: InfraView | undefined, infra: { servers?: ServerFile[]; pulls: ConsolePull[] } | undefined, zone: string, program: string, now: Date): AdminServer[]; // always jump, backup, core
export type Delivery = 'delivered' | 'pending' | 'failed' | 'unverifiable';
export function jumpDelivery(file: ServerFile | undefined, server: ClusterServer | undefined, step?: ReconcileStep): Delivery | undefined; // undefined without file or server
export const canChange = (s: AdminServer, infra: { allowed: boolean; writable?: boolean } | undefined): 'yes' | 'here-not' | 'not-you' | 'no-server';
```

Order of the rules of `situation`, first that matches: no view, no `servers.policy`, the programme not in the view, or `generated` missing or older than `STALE_MIN` → `unknown` (with the last known `server`); VM not `RUNNING` → `off`; VM with a check at `false` that is one of `handSteps` → `starting`; VM → `running`; host step `failed` or `refused` → `failed` with its `detail`; file without `delete` → `creating` (detail of the step when `waiting`); open pull of `serverPull` → `asked`; kept disk of that kind → `deleted-kept`; else `absent`. `byHand`: VM and no file.

- [ ] **Step 1: Failing tests**: one per situation, from `serversView` with a fresh `generated`; and:
  - `now` 16 minutes after `generated` → every server `unknown`, the core one still with its `server`;
  - without `infra` (GitHub does not answer): existing servers keep their situation and `byHand` is `false`; the missing ones are `unknown`, not `absent`;
  - `nato/sirtap` with only a backup server → `absent`, `running`, `absent`;
  - `jumpDelivery`: same lists in another order and `10.0.0.5` against `10.0.0.5/32` → `delivered`; a network missing → `pending`; same name, other fingerprint → `pending`; no `operatorKeys` and same names → `unverifiable`; step `failed` and lists different → `failed`;
  - `canChange`: `writable: false` → `here-not`; `writable` missing (older backend) → `here-not`; not allowed → `not-you`; `absent`, `asked`, `creating`, `off`, `unknown` → `no-server`.
- [ ] **Step 2:** `yarn backstage-cli package test --watchAll=false clusterServersAdmin` in `plugins/console` → fails, module not found.
- [ ] **Step 3:** Implement. **Step 4:** Tests pass, and `ClusterServers.test.tsx` still does. **Step 5:** Commit `Console: situations of the servers of a cluster`.

### Task 4: The page

**Files:** Create `components/serversAdmin/ServersAdminPage.tsx`, `ServersAdminPage.test.tsx`, `messages/serversAdmin.ts` (register in `i18n.tsx` like the others); modify `components/ConsoleRouter.tsx`, `services.ts`, and the messages of the menu.

**Interfaces — Consumes:** Task 3. **Produces:** `ServersAdminPage` on two routes, and `jumpForm(p: { server: AdminServer; file?: ServerFile })` as the place where Task 5 mounts.
- `/console/cluster/servers`: the cluster of `console.cluster` (zone, program).
- `/console/infrastructure/servers-admin`: the same page with a chooser of the programmes that have a cluster or a server; the choice stays in `?zone=&programme=`.
- Menu: service `cluster-servers` in console `cluster`, category `cat.security`, item `cluster/servers`; and item `infrastructure/servers-admin` in the service `clusters` of the platform. Labels: "Servers" / "Servidores" and "Servers administration" / "Administración de servidores".

The look is the mock-up `~/claude/servers-admin-mockup/index.html` ("Sin servidores" for the empty cases). Sections: Overview (cards), Jump server, Backup server, Core server, changes on their way (`PendingChanges`, `match="console/serverset-<zone>-<programme>-"`). Backup and core show state, addresses, checks and open steps, and no buttons ("This version cannot be administered from here yet").

- [ ] **Step 1: Failing tests** (the `fetchFake` pattern of `ClusterServers.test.tsx`):
  - nothing created: three cards, texts "This cluster has no jump server", "This cluster has no core server" with "Keycloak, the certificates and the secrets of this cluster are inside it and are not administered from here", and no text matching `/\b0\b/` in the cards;
  - `absent`: link to the Marketplace with zone and programme only when `allowed` and `writable`; otherwise "Ask a platform administrator";
  - stale host: "State unknown" and the date of the last data, and no "Running";
  - core with OpenBao sealed: the open step is shown, tone warn;
  - `/zone` answers 503: the page says so and the menu stays;
  - `console.cluster` missing: "This portal does not say which cluster it belongs to", no crash;
  - platform route: choosing `nato/cistest` changes the page and the address;
  - `writable: false`: "Changes are asked for in the platform portal", no form button.
- [ ] **Step 2:** Run them → fail. **Step 3:** Implement; every fact missing is "—". **Step 4:** They pass, with `services`, `i18n` and `ConsoleRouter` tests.
- [ ] **Step 5:** Commit `Console: servers of the cluster`.

### Task 5: The jump form and Take over

**Files:** Create `components/serversAdmin/JumpForm.tsx`, `JumpForm.test.tsx`; modify `ServersAdminPage.tsx`, `messages/serversAdmin.ts`.

**Interfaces — Consumes:** `jumpLists`, `cidrWhy` and `OperatorRow` of `servers.ts`; `useClusterPost`, `useChange`; `POST /infra/servers/jump`.

One form for the two lists: add or remove a network, add or remove an operator, replace a key. Below it, a summary of what changes, then **Create pull request**. Removing an operator carries the notice that their open sessions end (`refresquito-jump`, `lock_operator`). Take over (`byHand`): names and networks filled in and fixed, one empty key field per operator with the fingerprint expected.

- [ ] **Step 1: Failing tests**:
  - adding `192.168.20.0/24` posts exactly `{ zone, program, admin_cidrs, operators, base }`, the lists as JSON text, `base` equal to the `rev` of the file, and no `fingerprint` inside `operators`;
  - the last operator and the last network cannot be removed, and the reason is written;
  - nothing changed: the button is disabled;
  - an answer 400 "Somebody changed…" is shown and what was typed stays;
  - existing keys appear as fingerprints, never whole;
  - an open change of this jump: the form is closed with "A change is waiting" and the pull request;
  - delivery: "Delivered", "On its way", "Could not be delivered" with the detail, "Cannot be checked: the host is older";
  - Take over: the button stays disabled until every key is filled; without `operatorKeys` the page says to update the host.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Pass, with Task 4's tests.
- [ ] **Step 5:** Commit `Console: change the jump server by pull request`.

### Task 6: Proof on screen and documentation

**Files:** Modify `docs/` page of the console that lists the routes (the one that names `infrastructure/servers`), and the state of the spec.

- [ ] **Step 1:** Local console with invented data (no cluster): screenshots at 1440 and 390 px, in both languages, of: nothing created, jump only, everything running, stale host, the form, Take over. No horizontal scroll, no browser error. Compare with the mock-up and fix.
- [ ] **Step 2:** Existing pages `infrastructure/servers` and Marketplace look the same as before.
- [ ] **Step 3:** Commit; ask the user before pushing the two branches as draft pull requests. The opennebula one goes first; the console works without it ("Cannot be checked").
- [ ] **Step 4 (needs a live jump server, with the user):** Take over, add an operator, see "Delivered", log in with it, remove it, see its open session end and the login refused. Until it runs, the phase is reported as "not tested live".
