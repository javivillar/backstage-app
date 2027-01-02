# Cluster servers, phase 3: people and sign-in policy of Keycloak by pull request

Date: 2027-01-02 · Status: approved by the owner on 2027-01-02 · Repos: opennebula (host), refresquito-images (core image),
backstage-app (console), refresquito-services (charts, bootstrap) · Comes from `2026-12-31-cluster-servers-admin-design.md`
(section 6, phase 3), which stays in force where this document says nothing.

## Intent

The owner wants every change of a cluster's servers to be a pull request, with a record and an approval. In Keycloak
one thing escapes it: **who is in each group**. Access administration changes it at once. The sign-in policy cannot be
changed from the console at all. This phase closes both, and takes from the console the power to change people.

## Decided by the owner

- Option A: the core server collects its configuration and applies it itself (2026-12-31, confirmed 2027-01-02).
- Everything by pull request, people in groups included (2026-12-31).
- **Who approves** (2027-01-02): an ordinary group is merged without waiting when the administrator of its product asks;
  a sensitive one (`backstage-admin`, `argocd-admin`…) waits for a second person.

## Found while designing (read 2027-01-02)

1. **Groups and clients already go by pull request**: Manage › IAM edits `bootstrap/app-of-apps/platform/iam.yaml` or the file
   of an application, and a reconciler or the provisioner of the application applies it. Two owners of one client would fight.
2. **The portal of a cluster installed from the list can only read GitHub** (`platformRepoReadOnly`). The administrators
   of a product sign in there, with the Keycloak of their cluster; they are nobody in the platform portal. So they
   could not open the pull request the owner wants to be merged without waiting.
3. **Applications also put people in groups**, from their own declaration in git: the Alfresco site groups, and
   `activepieces-user`. The Activepieces pages of the console do the same with `activepieces-user`.
4. `platform-provisioner` (`manage-realm`, `manage-users`) lives in the cluster, because applications make their clients with it.
5. A cluster without core server has its Keycloak inside (`nato/sirtap`).

## Goals

- Every change of people made from the console leaves a merged pull request that says who asked, for whom, and why.
- An ordinary change normally works in about 10 minutes and nobody waits for the platform team, except the first time a group is used.
- The console of a cluster with a core server cannot change Keycloak people by itself.
- A difference between git and Keycloak is seen.

## Non-goals

- Creating, deleting or disabling people, passwords, second factors. People of an identity hub. The realm `master`.
- Groups and clients: Manage › IAM keeps them; the Keycloak tab links there. **This replaces the "groups, clients" of the
  earlier design, section 3.**
- Redesign of the roles of Backstage. Taking `platform-provisioner` out of the cluster (see Limits).
- Clusters without core server: Access administration works there exactly as today.

## Anti-goals

- Somebody loses access on the first day. A cluster left without administrators.
- A cluster that can ask for changes of another one, or approve its own sensitive ones.
- A GitHub write token inside a cluster. A screen that says "done" when only git changed.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. The core collects** (**chosen by the owner**) | git → host → core server → its own Keycloak | works with the cluster stopped; needs a new core image |
| B. The reconciler of the cluster | people beside the groups in `iam.yaml` | no image; does not work with the cluster stopped, and the power stays in the cluster |

For how the administrator of a product asks, because of finding 2 (confirmed by the owner, 2027-01-02):

| | How | Trade-off |
|---|---|---|
| **1. The host opens the pull request** (**proposed**) | the portal sends the request to the host, which checks it, opens the pull request and merges the ordinary ones | no token in the cluster, and a cluster that is taken cannot approve a sensitive group; the host needs a GitHub write token |
| 2. Only in the platform portal | as jump and backup | no new path, but the platform team does every change: against the decision on approval |
| 3. A write token in each cluster | the portal opens and merges | least work; with no branch protection, one cluster could change `main`, and so all of them |

## Design

### 1. The path of a change

```
portal of the cluster ─ request ─► host ─ checks ─ pull request ─┬ ordinary: merged by the host ─┐
                                                                 └ sensitive, policy: a person ──┤
core server ◄─ pull, 5 min ─ host publishes ◄──────────────── main ◄─────────────────────────────┘
     └─ applies, reports ─► host ─► topology.json ─► portal
```

- **Request**: `POST /access/request` to the host, on **a port of its own, open only to the addresses of the nodes of clusters with a core
  server**. 8444 stays closed to nodes and pods. One JSON: action (`add`,
  `remove`), group, user name, who asks, reason (at most 200 characters), and an id made by the portal; the same id twice is one request.
  The answer is only "received" or why not. The portal reads the result with `GET /access/state` and the same key: its requests with their pull
  requests, and the last report of its core. **User names never go in `topology.json`**, which every cluster receives: only numbers and states.
- **Who may send it**: a request key of the cluster, made by the host, kept in the OpenBao of that cluster and given to the portal
  only. The key decides the cluster; the body cannot name another. Wrong key 403; at most 30 requests pending and 120 an hour per cluster.
- **The network-facing service never holds the GitHub token.** It only stores the request; the reconcile of the host
  (every 5 min) reads it, checks it, and opens the pull request with a token limited to the repository opennebula
  (contents and pull requests), in a file only root can read.
- Requests go one after another, each on the newest `main`. After merging, the host takes `main` and publishes in the same pass. A
  cluster being created holds the reconcile, and so the requests: the portal shows them as waiting.
- **One open pull request per group.** Another request for a group that waits for a person is kept until that one is merged or closed, and
  made again on the result. Other groups go on, because each has its own file.

### 2. The files: one per group

```
configuration/server-config/<zone>-<programme>/keycloak/groups/superset-admin.json
configuration/server-config/<zone>-<programme>/keycloak/sign-in.json
```
```json
{ "component": "keycloak", "zone": "nato", "program": "sirtap", "group": "superset-admin",
  "approval": "product", "list": "full", "members": ["ana", "luis"] }

{ "component": "keycloak", "zone": "nato", "program": "sirtap",
  "sign_in": { "max_failures": 10, "lock_minutes": 15, "idle_minutes": 30, "session_hours": 10, "password_length": 12 } }
```

- One file per group, so a change of one group never touches another, and a sensitive request that waits does not stop the ordinary ones.
  The host joins them in the one document the core collects, with the digest of each group.
- Only user names, never e-mail or full name. A group without a file is **not managed**: shown, and left alone.
- Each field of `sign_in` is optional; an absent one is not touched.
- `approval: person` is forced by the host for `admin`, `backstage-admin`, `cnoe-admin`, `argocd-admin`, `headlamp-admin` and `s3-admins`
  (the list `PORTAL_ONLY` of the console), whatever the file says.
- `list: shared` is for a group that an application fills too (`activepieces-user`, the `data` groups of an application): the file adds
  its people and takes out those that leave the file, and **everybody else in the group is left alone**.

### 3. Who decides

| Change | Who can ask | Merged by |
|---|---|---|
| People in an ordinary group | administrator of that product, or of the portal (the rules of today) | the host, at once |
| People in a sensitive group | administrator of the portal | a person of the platform team, in GitHub |
| Sign-in policy | administrator of the portal | a person of the platform team, in GitHub |
| First files of a cluster; first file, `approval` or `list` of a group | the host prepares it, or the platform team | a person of the platform team, in GitHub |

- The host believes the portal about **who asks** for an ordinary group: only the portal knows the administrators of each product.
  It does not need to believe it for the sensitive ones. That is the reason of the two ways.
- Access requests (somebody asks, the administrator of the product approves) stay; the approval sends the request to the host.
- **A new group waits for a person once**: a group of Manage › IAM can carry any role, so the list of six names is not enough. Who merges its
  first file decides if it is `product` or `person` from then on.
- The double approval inside the portal stops in these clusters: the person who merges is the second one. The title says who asked.
  With only one person in the platform team, that person merges their own request, as today, and the record says so (my call). GitHub
  cannot force two people (no branch protection).

### 4. What the core server does

`refresquito-keycloak-pull`, every 5 minutes, the same shape as the one of the backup server.

- **Its account**: a confidential client `refresquito-core-keeper` in the realm of the platform, never in `master`, with
  `manage-users`, `view-events` and `manage-realm` (the policy needs it). Its secret stays on the data disk, root only, and never leaves the
  VM. It needs the client scope `kc-admin-api`. The realm does not exist when the core starts, so it is made after the bootstrap. **Spike before the plan**: whether the host can
  make it during the installation without a person; if not, one command with an administrator of Keycloak.
- **Taking a group over**: the first time, the live members of a `full` group must be the same as the file's. If not, the group is `waiting`,
  with the names that differ, and nothing changes. The tab offers **Settle**: a pull request with the live people, that a person merges. The same
  button settles any later difference.
- **Afterwards the file is the whole list** (`full`). The server acts on a group only when **its own file** changed, so a person taken out by
  hand is never put back by a change of another group. A change of the same group while such a difference is open is held, and the
  request says that it must be settled first.
- Who is removed loses the open sessions. An access token already given goes on until it ends: 5 minutes, 1 hour for Operaton.
- **Between versions**: a person missing in Keycloak is reported, not added again. A person added by hand is removed from a sensitive group at the
  next pass, and only reported in an ordinary one.
- **Emergency**: `refresquito-core keycloak-hold 4h` on the core server, through the jump server, stops every change of this program, so that a rescue
  administrator added by hand stays. It ends by itself (24 h at most), and the portal shows it.
- A user name that does not exist is reported and does not stop the others. Service accounts and people of a hub in a group are
  left alone: never removed.
- **Last administrator**: the change of that group is refused if `backstage-admin`, or the administrator group of a product that has somebody
  today, would be left **by this change** without an existing, enabled person. Here people of a hub count. The host checks the names; the server checks that they exist.
- **Report**: digest, result, differences, and the list of groups with their product (security tag) and user names. Also the number of
  locked accounts and of failed sign-ins in 24 hours: numbers, without names. Limit 256 KB. The names reach only the portal of that cluster, which
  shows them to who sees those groups today.

### 5. The first files

Made by the host from the report of the core, not from the portal, in one pull request that a person merges: each group with its live
people, `shared` for the ones an application fills. A group made later in Manage › IAM enters with the first request for it: the host makes its
file with the live people and the change, and that pull request waits for a person.

The bootstrap also puts the people of the realm file in their groups when it runs again. In a cluster that has switched it leaves the groups
alone (the realm carries a mark).

### 6. Sign-in policy

Limits checked in the three places: failures before the lock 3–10, lock 5–60 min, idle 5–60 min, longest session 1–12 h, password
length at least 12. The form says the effect before asking: a shorter session signs out who passes it; a longer
password is asked for at the next change, not now.

### 7. Console

- **Cluster › Servers › Keycloak**: state, differences, groups by product with their people, policy and its form, locked
  accounts and failed sign-ins, requests under way. Buttons to Access administration and Manage › IAM.
- **Access administration and Access requests keep their screens.** With a core server, the change says "asked for" and then:
  *waiting for the platform team*, *merged, server not updated yet*, *applied* (with the time of the server), *refused* with its reason.
- Reason is a new field: optional for an ordinary group, required for a sensitive one and for **Urgent**, which only adds a label.
- The history (`access_changes`) keeps being written, with the number of the pull request.
- **What loses its permission**: `backstage-admin-sa` goes without `manage-users` in clusters with a core server. So there the scaffolder
  actions that create, change or delete users and group memberships are not registered, and the Activepieces pages that create a project or add
  somebody send an ordinary request for `activepieces-user` instead of writing; they say that the person gets in when it is applied. `manage-clients` is reviewed in the plan: if only the templates of clients
  use it, it goes too.
- The permission is taken **last**, when the first file of that cluster is applied, and can be given back with one setting.
- Sign-in, menus and permissions of the portal do not change. A new group counts at the next sign-in, as today.

### 8. When something is missing

| Situation | What happens |
|---|---|
| No core server | as today; the tab says that Keycloak is inside the cluster |
| Core without the new image, or without its account | as today; the tab says what is missing |
| No first file yet | as today; the tab offers to ask for it |
| Host or GitHub out of reach | the request waits up to 24 hours and is shown; then *expired*, never applied late |
| Core switched off | the request is merged and stays *server not updated yet* |
| Emergency | an administrator takes somebody out in Keycloak: it stays, and the difference is shown until it is settled. To add somebody to a sensitive group: `keycloak-hold` first |

"As today" includes writing at once: a cluster changes its way **once**, with its first file, never half and half.

## Limits that stay (said to the owner)

- The cluster still holds accounts that can change people: `platform-provisioner`, and `refresquito-bootstrap` (key `core-iam`), which administers every
  realm but `master` and could also change the account of the core. Whoever takes the cluster could put themselves in a
  group, and with enough knowledge hide it. What improves is the normal use, not the defence against a cluster that is lost. Taking them out needs
  another way for applications to make their clients.
- Whoever takes the portal can ask for ordinary groups in the name of anybody, as today; now with a record outside the cluster.
- User names stay in the history of git.

## Tests that must pass

- Ordinary: asked by the administrator of a product, merged without a person, applied, and the person gets in at the next sign-in.
- Sensitive: the host never merges it, also when the file says `product`, and when the portal lies about who asks.
- A key of one cluster cannot ask for another. A replayed id does nothing. 31 pending: refused.
- Two requests for the same group in the same pass: both are there.
- First file with somebody missing: nobody loses access. Last administrator: refused on the host and on the server.
- Taken out by hand: not put back, also after a change of another group. Put by hand in `argocd-admin`: out at the next pass; not while held.
- A sensitive request waits three days while ordinary ones of other groups are applied.
- `topology.json` of another cluster has no user name. The bootstrap run again changes no group.
- All administrators come from a hub: changes are still applied.
- The application that fills its group goes on working.
- Core stopped, host stopped, GitHub stopped: states of section 8.
- No secret, e-mail or full name in git, pull request, report or journal.

## Order of work

1. Spike: the account of the core, and the delivery of the request key. 2. Core image: pull and report, without changing anything. 3. Host: publish, requests,
pull requests. 4. Console. 5. Core: apply. 6. Permission taken from `backstage-admin-sa`. Steps 2 to 4 change nobody's access.

## Left to the builder

Names of functions, tables and files not written here; texts (EN and ES); the exact form of the report; how requests are kept on the host.
