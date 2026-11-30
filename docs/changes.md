# Changes: the register of changes

Every change to the platform is a pull request. **Changes** is the register of them in each of the three consoles:
what changed, who asked for it, who approved it and whether it is in service. It is the change management of the
platform read from where it already happens (GitHub and Argo CD): nothing is stored and nothing is approved here.

| Console | Menu | Path | What it lists |
|---|---|---|---|
| Platform | Platform › Changes | `/console/infrastructure/changes` | zones, programmes, networks, virtual machines, clusters, images, the image registry |
| Cluster | Cluster › Changes | `/console/cluster/changes` | the services of the cluster (charts), its installation, and what the platform changed of this cluster |
| Portal | Support › Changes | `/console/changes` | prices, backup plans, copies and recoveries, the business model, new applications, promotions, exercises |

A change that touches two consoles appears in both (a price is a change of the portal and of the chart of the
cluster). No existing screen is changed.

- [What it shows](#what-it-shows)
- [Who asked and who approved](#who-asked-and-who-approved)
- [State](#state)
- [Type of change](#type-of-change)
- [What is not in the register](#what-is-not-in-the-register)
- [Settings](#settings)
- [When something is wrong](#when-something-is-wrong)
- [Limits](#limits)
- [Code and tests](#code-and-tests)

## What it shows

- **Figures** of the last 30 days: changes, waiting for approval, approved, approved but not applied, asked for and
  approved by the same person, outside the process (no pull request).
- **The last 30 days**: one column a day with the changes asked for that day.
- **The list**, newest first: when it was asked for, the change and its pull request, kind and type, what it affects,
  who asked for it and from where, who approved it, its state. Filters by state, by kind and a search (title, pull
  request, people, what it affects). **Export the register** saves what is listed as CSV.
- **One change** (select a row): its path in five steps — asked, checks, reviewed, approved, in service — with who and
  when, a warning when a step was skipped, the files it changes and the link to GitHub.
- **Refresh** reads GitHub, Argo CD and the host again. Otherwise the backend reads GitHub on its own every five
  minutes, so the page opens at once with what was last read (never older than ten minutes).

## Who asked and who approved

- **Asked by**: the console opens its pull requests with the token of Backstage, so their author is always the same
  account. The console writes `by user:<namespace>/<name>` in each one, and that name is who asked. Any other pull
  request was asked for by its author.
- **Approved by**: who merged the pull request. A review that approves it, by somebody other than who asked, is shown
  as "reviewed by".
- **Same person**: who asked merged it, and nobody else reviewed it.
- **Merged without a review**: merged by somebody else, with no review.

Who asks in the console is a user of the portal and who merges is a GitHub account: `console.changes.people` says which
GitHub login is which person, so that both names can be compared. Without it they are different names and "same
person" is not detected for the changes asked from the console.

## State

| State | Meaning |
|---|---|
| Waiting for approval | open; nothing against merging it |
| Waiting · checks running / checks fail / conflict | open; why it cannot be approved yet |
| Approved | merged; nothing says more (a change no Argo CD application reads, an application at a revision that was not read, the repository of the images, or a host that does not say where it is) |
| Applied | merged, and every Argo CD application that reads a path it touches is at a revision with the merge, and Synced or synchronised with success after it |
| Approved, not applied yet | merged; one of those applications is still at an older revision |
| Approved, not applied | merged; the Argo CD application has the revision but is OutOfSync and has not synchronised with success since; or the host failed to apply it |
| Cancelled | closed without merging |
| No pull request | a commit of the main branch that belongs to no pull request |

The copy of the documents that the operations assistant answers from (`charts/opsassistant-oneke/files/docs/`,
written by `gen-techdocs.py` in almost every pull request) does not count: a change is not held as "not applied"
because the assistant has not taken its documents yet.

### Applied on the host

A change of the repository of the host (`console.infra.repo`) is applied by the host, which follows the main branch
every 5 minutes and publishes what it did with its inventory (`reconcile` of `topology.json`, in the ConfigMap of
`console.zone.configMap`). From it:

| What the host says | State |
|---|---|
| its checkout is at the merge commit, or a later one | **Applied** ("The host has it · commit …") |
| it is at an older commit | **Approved, not applied yet**; "cannot follow the branch" when it reports an error (local changes in its checkout) |
| it has the commit, the pull request touches `network.toml` and applying the networks failed | **Approved, not applied** |
| it has the commit and the step of a cluster file the pull request touches failed or was refused | **Approved, not applied** |
| it has the commit and that step is still running in OpenNebula | **Approved, not applied yet** |

A change of the tooling (the scripts of the host) is applied once the host has the commit: it is what runs next.

## Type of change

- **Standard**: asked with a form of the console or a template (a branch `console/...`, `promote-...`, `deploy-...`,
  `business-map-import-...`, `request-image-...`): always the same shape.
- **Normal**: a pull request written by hand.
- **Emergency**: a commit without pull request. An action of the console that is written straight to the branch (it
  carries `by user:`) is listed as standard, with who asked for it.

## What is not in the register

- Pull requests that only change documents (`*.md`, `docs/`, `.github/`, evidence of an image).
- In the repository of the specifications, anything the console did not ask for.
- Changes made on the cluster by hand (`kubectl`): Argo CD shows them as OutOfSync, but nothing says who made them.
- Membership of Keycloak groups: see Access administration and Control and evidence.

## Settings

All optional (`app-config`):

| Key | Default | |
|---|---|---|
| `console.infra.repo` / `.branch` | `javivillar/opennebula` / `main` | the repository of the host (already used by the platform console) |
| `console.manage.repo` / `.branch` | `javivillar/refresquito-services` / `main` | the repository of the services |
| `console.changes.imagesRepo` / `.imagesBranch` | `javivillar/refresquito-images` / `main` | the repository of the VM images |
| `console.changes.specsRepo` | `businessMap.exercises.repo`, or `javivillar/refresquito-specs` | the repository of the specifications |
| `console.changes.people` | none | map of GitHub login → user of the portal, e.g. `javivillar: javi` |
| `console.cluster.zone` / `.program` | | the cluster of this portal: the platform changes that touch it are listed in Cluster › Changes |

The token is the one of `integrations.github` (it needs to read pull requests, contents and checks of those
repositories). Argo CD is read with the instance of `argocd.appLocatorMethods`.

## When something is wrong

| What you see | Cause | What to do |
|---|---|---|
| "<repo> could not be read: its changes are missing here" | the token cannot read that repository, or GitHub failed | give the token of Backstage access to it; the log says why (`changes:`) |
| "Argo CD could not be read" | no Argo CD instance in the configuration, or it refused the login | merged changes show as Approved; see the log |
| every open change is "Waiting for approval", never "checks fail" | the token cannot read the checks | add *Checks: read* and *Commit statuses: read* to the token |
| "same person" never appears for changes asked from the console | `console.changes.people` is not set | map the GitHub logins of who merges |
| platform changes stay in Approved, never Applied | the host does not publish its reconcile status (reconcile off, or an old host), or the ConfigMap cannot be read | `[reconcile] enabled` in network.toml of the host; the log says why (`changes:`) |
| a change of yesterday is missing | more than 200 pull requests moved since | narrow with the search of GitHub; see Limits |

## Limits

- The 200 pull requests last updated of each repository, and the 100 last commits of its main branch.
- The first 40 files of a pull request decide its kind and which Argo CD applications it touches.
- The host says where its checkout is and how the networks and the clusters went, not each step of each change: a
  change is taken as applied when the host has its commit and reports no failure of what it touches.
- The repository of the images is applied by nobody (an image is built and registered by hand): its changes stay
  in Approved.
- Read only: approving, merging and cancelling stay in GitHub (and Cancel in the page that asked for the change).

## Code and tests

| File | |
|---|---|
| `packages/backend/src/plugins/changes.ts` | `GET /api/changes?scope=platform\|cluster\|portal[&days=][&fresh=1]` |
| `packages/backend/src/plugins/changesModel.ts` | what a pull request changes, who asked and approved, its state (pure; `changesModel.test.ts`) |
| `packages/backend/src/plugins/changesGithub.ts` | one GraphQL request for the pull requests of a repository, one for its commits |
| `plugins/console/src/changes.ts` | filters, search, the days, the steps of a change, CSV (`changes.test.ts`) |
| `plugins/console/src/components/ChangesPage.tsx` | the page, one for the three consoles |
| `plugins/console/src/messages/changes.ts` | its texts, English and Spanish |
