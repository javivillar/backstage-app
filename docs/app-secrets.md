# Secrets of an application

The tab **Secrets** of a business application in the console: which secrets it has in its namespace, where each one
comes from, which workloads read it and how old it is. A value stays hidden until someone who may see it asks for it,
says why, and that is recorded.

Console: the page of a business application that runs in this cluster (`/console/entity/default/component/<name>`),
group **Secure › Secrets** (`/secrets`). The classic catalogue page is not changed. For the secrets the platform
makes it is a read-only tab: it creates, changes and rotates nothing. The one thing it writes is the value of a
secret the application declares itself ([below](#secrets-the-application-declares)).

- [What it shows](#what-it-shows)
- [Where a secret comes from](#where-a-secret-comes-from)
- [State](#state)
- [Seeing a value](#seeing-a-value)
- [Who may see what](#who-may-see-what)
- [Secrets the application declares](#secrets-the-application-declares)
- [The record](#the-record)
- [What the portal may read](#what-the-portal-may-read)
- [Settings](#settings)
- [When something is wrong](#when-something-is-wrong)
- [Limits](#limits)
- [Code and tests](#code-and-tests)

## What it shows

- **Figures**: secrets and values, how many a workload reads, how many need attention, how many are generated in the
  namespace, the oldest one, and how many values were shown in the last 90 days.
- **The list**: one row per Secret, the ones that need attention first. Name and what it is for, the names of its
  values (never the values), where it comes from, the workloads that read it, when it last changed, its state.
  Filters: all, need attention, one per origin; the search looks at secrets, values and workloads.
- **One secret** (select a row): its way as a flow — where it comes from → the ExternalSecret that writes it → the
  Secret → the workloads that read it — and its values, hidden, with how each one is used (an environment variable
  and its name, a mounted file, a pull secret).
- **Who has seen a value**: the record of the last 90 days for this application.

Not listed: the machinery of the cluster (`kubernetes.io/service-account-token`, `helm.sh/release.v1`,
`bootstrap.kubernetes.io/token`).

"What it is for" comes from the names the application charts give their secrets (`<release>` the database,
`<release>-s3`, `-dms`, `-processes`, `-events`, `-pull`, `-alerts`, `-catalog`, `-analysis`, `-dashboards`,
`-superset`, `-flow-key`); any other secret shows its Kubernetes type.

"Last changed" is the last write of the data of the Secret (its `managedFields`), else when it was created. A label
or an annotation changed later does not count.

## Where a secret comes from

| Origin | How it is told | Meaning |
|---|---|---|
| Generated here | an `ExternalSecret` targets it with a `generatorRef` | created in the namespace by a generator of External Secrets; in no file and in no store |
| Zone secret store | an `ExternalSecret` targets it from a store | copied from the secret store of the zone; the tab shows the store, the key and how often |
| Certificate | annotation `cert-manager.io/certificate-name` | issued and renewed by cert-manager |
| Written by the chart | label `app.kubernetes.io/managed-by: Helm` | made by the chart of the application from its values |
| Set by hand | none of the above | a person or a script wrote it; nothing renews it and a new installation would not have it |
| Declared by the application | the chart lists it in its ConfigMap `<release>-declared-secrets` | declared in the file of the application; its value is set from this tab, per stage |

## State

| State | When |
|---|---|
| Not synchronised | its `ExternalSecret` is not `Ready`; the message of External Secrets is shown |
| Waiting for a value | a declared secret whose Secret, or one of its declared values, is not there yet |
| Old | its data did not change for more than 365 days |
| Not used | no Deployment, StatefulSet, DaemonSet, CronJob or Job of the namespace reads it |
| In use | none of the above |

Who reads a secret is taken from the pod templates: `env[].valueFrom.secretKeyRef`, `envFrom[].secretRef`, secret
volumes (also projected) and `imagePullSecrets`. A Job made by a CronJob is counted once, as its CronJob. A secret
that a workload reads through the Kubernetes API, or a pull secret given by a ServiceAccount, is not seen and shows
as not used.

## Seeing a value

1. **Show** on a value opens a short form: the secret and the value you are about to see, and **why you need it**
   (5 to 200 characters).
2. The portal writes the row of the record, then reads that one Secret and answers with that one value.
3. The value is on the screen for 30 seconds, with **Copy** and **Hide**; then the page forgets it. A value that is
   not text is shown as base64.

One value at a time: showing another hides the one before. Changing of secret hides it too.

## Who may see what

| | The list, the flow, the record | A value |
|---|---|---|
| Anyone who can open the application | yes | no — **Show** is disabled, with a link to Access requests |
| The owners of the application (the group in `spec.owner`) | yes | yes, with a reason — except the credentials of the platform |
| `backstage-admin` and `appSecrets.groups` | yes | yes, with a reason, all of them |

**Credentials of the platform.** A secret that comes from the secret store of the zone is not the application's own:
it is a credential of the platform lent to it — the accounts its provisioner uses on the platform services
(`<release>-provisioner`: administrators of Alfresco, Operaton, Grafana, Superset, SeaweedFS, a client secret of
Keycloak, a token of DataHub) and the pull token of the cluster (`<release>-pull`). An owner of the application who
could read them would become an administrator of the platform, so their values are only for the administrators of
the portal. If the ExternalSecrets of the namespace cannot be read, where a secret comes from is unknown and it is
treated as one of these.

The application is always named by its catalogue entity, read with the credentials of who asks; the namespace is the
one in its annotation `backstage.io/kubernetes-namespace`, never one the browser sends. So the tab is as trustworthy
as the catalogue: whoever can register an entity that names a namespace and themselves as owner can ask for its
values, where the portal may read them (see below). Entities reach the catalogue through reviewed repositories.

## Secrets the application declares

An application of the Python or Spring framework can have secrets of its own, like the key of an external API. It
declares them — a name and the names of its values, never a value — and their values are set from this tab, in each
stage on its own. Needs a chart that takes declarations (python-app-oneke 0.31.0, spring-app-oneke 0.12.0): with an
older chart none of this is drawn and the tab is as described above.

```
Declared in                 Value set from this tab        Secret in the namespace      Used by
file of the application  →  stage dev / pre / pro       →  <release>-<name>          →  the workloads it names
(services repository)       kept in that namespace                                      (environment variables)
```

The value is **not** in the secret store of the zone and not in git: the portal writes it straight into a Kubernetes
Secret of the namespace of the instance. The store namespace holds administrator passwords of the platform, and the
portal has no write access there.

### The contract with the charts

- **Declaration**: top-level `secrets:` of `bootstrap/app-of-apps/apps/<app>.yaml` in the services repository
  (`console.manage.repo`), the same for every stage:

  ```yaml
  secrets:
    - { name: maps, description: Map tiles of the shelter finder, keys: [MAPS_API_KEY], workloads: [api] }
  ```

  `name`: 2 to 31 lower case letters, digits and hyphens, a letter first, no hyphen last. `keys`: at least one,
  capital letters, digits and `_`, each one an environment variable, unique in the application. `workloads`: the
  roles that read it; left out, the chart gives its default.
- **What the chart says back**: the ConfigMap `<release>-declared-secrets` of each instance namespace, key
  `secrets.json`: `secrets` (each with `name`, `secret`, `description`, `keys`, `workloads: [{role, kind, name}]`),
  `reserved` (names a secret may not take), `workloads` (the roles the application has: `api` and `web` for Python,
  each service and `web` for Spring), `defaultWorkloads` and `reservedKeyPrefixes` (how a value name may not start:
  the variables the platform sets). The portal reads all its rules from there. `<release>` is `<app>-oneke` in pro
  and `<app>-<stage>-oneke` in dev and pre.
- **The Secret**: `<release>-<name>`, read by the workloads with an optional `secretKeyRef` per key. The chart does
  not create it; the portal does, with the label `refresquito.io/declared-secret: "true"`.

Which application and stage an entity is comes from its annotations `refresquito.io/application` and
`refresquito.io/stage` (pro when it has none), and its namespace has to end with the release they give; otherwise
nothing is declared or set from it.

### What the tab adds

- **Secrets of the application itself**: what this is, the three steps (declare → set the value → used) and
  **Declare a secret**: name, what it is for, the names of its values, the workloads that read it → **Open the pull
  request**. The form refuses what the chart would refuse (a name of the platform, a value name that starts like a
  variable of the platform, a workload the application does not have) and the file is checked again: a name declared
  already, or a value name of another secret, is refused.
- **Changes asked for**: the pull requests of the declared secrets of this application (branches
  `console/appsecret-<app>--…`), with Refresh and Cancel ([Changes asked for](pending-changes.md)).
- In the list: the filter **Of the application**, the origin **Declared by the application**, the state **Waiting
  for a value**. A declared secret is listed before it has a Secret.
- In a declared secret: per value **Set value** / **Change value** (the new value, typed hidden; why; whether to
  restart the workloads that read it, on by default), **Show** as for any secret once it has a value, and **Remove
  this secret**.
- **Who has seen or set a value**: the record, with what was done.

### Setting a value

The portal creates the Secret, or patches it touching only that value (1 to 65,536 bytes; reason 5 to 200
characters). With **Restart**, each Deployment of the declaration gets the annotation
`kubectl.kubernetes.io/restartedAt` on its pod template, as `kubectl rollout restart` does; without it the workloads
read the value the next time they start. The row of the record is written first; a write that fails adds a second
row (`failed`). The value is never stored by the portal, logged, or returned.

### Removing a secret

The declaration is shared by every stage, the values are not. **Remove this secret**:

1. deletes the Secret of **this** stage now (after the merge the portal has no permission on it any more, and Argo CD
   does not prune a Secret it did not create);
2. looks at the other stages of the application (the catalogue entities with the same
   `refresquito.io/application`): while one of them still holds a value, **no pull request is opened** and the tab
   says which; remove the secret from the tab of that stage first;
3. when none does, opens the pull request that takes the entry out of the application file (and `secrets:` with the
   last one). A stage that could not be checked is named, to be looked at before merging.

### Who may do what

| | Declare, remove | Set a value |
|---|---|---|
| Anyone who can open the application | no | no |
| The owners of the application | yes | in stage **dev** only |
| `backstage-admin` and `appSecrets.groups` | yes | in every stage |

A stage the portal does not know counts as pro. A user who may not sees the button disabled, with the reason.
Seeing a declared value follows the rule of every other secret (owners and administrators, with a reason). A pull
request of the list can be cancelled by who asked for it or by who may declare.

### The file edit

The application file is edited with the helpers of Manage (`manageModel.ts`): only `secrets:` is written again, an
entry is added as one flow line, and the rest of the file — comments included — stays byte for byte. One limit of
those helpers: a comment at the end of the line of a flow entry of the list (`- { … }  # note`) is lost when the list
is rewritten.

## The record

Table `secret_views` in the database of the plugin `app-secrets`: when, who, the entity, the namespace, the secret,
the value's name, the reason, what was done (`action`: `shown`, `set`, `removed`) and how it ended (`result`: `done`,
`refused`, `failed`). Never the value. Rows are only added; the ones older than 730 days are deleted once a day. The
tab lists the last 90 days of its namespace (at most 200 rows).

The column `action` came with the declared secrets: at start the plugin adds it to a table that has none (default
`shown`, which every earlier row was). Earlier rows say `shown` in `result` where new ones say `done`; both are read
as done. A removal has `*` as the value's name.

Without a database the plugin gives no value at all, and sets and removes none (HTTP 503): nothing happens to a value
without its row.

## What the portal may read

The service account of Backstage has **no** cluster-wide permission on Secrets. Each application chart gives it a
Role in the namespace of its application (refresquito-services, `python-app-oneke` and `spring-app-oneke`,
`portal.secrets`): `get` and `list` on `secrets` and on `externalsecrets`. So the portal can read the secrets of the
business applications and of nothing else — not the secret store, not Keycloak, not the platform services.

For the declared secrets the charts add, in the same namespace: `get` on the ConfigMap `<release>-declared-secrets`;
and, once at least one secret is declared, `create` on `secrets`, `update`, `patch` and `delete` only on the declared
`<release>-<name>`, `get` and `patch` on the Deployments a declaration names. Nothing else can be written: any other
Secret of the namespace, and every Secret of any other namespace, stays read-only or out of reach.

Listing Secrets returns their values to the backend; it keeps the names and drops the rest before answering
(`secretOf`, tested). The values of the list never reach a browser or a log.

## Settings

`app-config`, all optional:

| Key | Default | What |
|---|---|---|
| `appSecrets.groups` | none | groups that may see values of every application, besides `backstage-admin` |
| `appSecrets.productionLifecycles` | `[production]` | `spec.lifecycle` values for which the form says "a production value" |
| `console.manage.repo`, `console.manage.branch` | `javivillar/refresquito-services`, `main` | where the application files are (the repository of the other pull requests of the console) |

The pull requests use the token of `integrations.github` (Contents and Pull requests: write on that repository).

## When something is wrong

| What you see | Why | What to do |
|---|---|---|
| "The portal may not read the secrets of `<ns>`" | no Role for Backstage in that namespace | upgrade the application to a chart with `portal.secrets` (python-app-oneke 0.30.0, spring-app-oneke 0.11.0) and check it is not turned off |
| No tab Secrets | the entity is not a business application, or has no `backstage.io/kubernetes-namespace` | — |
| "…so who uses each secret may be incomplete" | ExternalSecrets or a kind of workload could not be listed | the Role of the chart, or the ClusterRole of Backstage (cnoe-oneke) |
| **Show** disabled for an owner, with a note about the database | the plugin has no database | see the log of Backstage at start (`app-secrets:`) |
| A generated secret shows "Written by the chart" | the chart runs in manual mode (`db.passwordMode: manual`) | expected |
| No card "Secrets of the application itself" | the chart has no ConfigMap `<release>-declared-secrets`, or the entity lacks `refresquito.io/application` / its namespace does not match its stage | upgrade the chart; check the annotations of the entity |
| A declared secret does not appear after the merge | Argo CD has not synchronised the application yet | wait, or synchronise it |
| "The portal may not write `<secret>`" | the Role of the chart does not name that secret yet (declared, not synchronised) | wait for the synchronisation |
| The application does not synchronise after a declaration | the chart refused it (a reserved name or value name) — the form checks the same lists, read from the ConfigMap | fix the entry in the application file |

## Limits

- The secrets of the platform are read only: no rotation and no editing. To change one, change where it comes from.
- A declared value lives only in the Secret of its namespace: it is in no store and in no backup of git. A new
  installation, or a namespace made again, waits for its values to be set again.
- Removing a secret deletes the value of the stage it is asked from; the owners of the application may do that in
  every stage, though they set values only in dev.
- After a removal the workloads keep the old value in their environment until they restart.
- The values shown are not kept anywhere by the portal, but a browser that showed one had it in memory for up to
  30 seconds, and the clipboard keeps what **Copy** put there.
- The reason is free text; nobody approves it. It is evidence afterwards, not a gate.
- The record is not yet part of Control and evidence.

## Code and tests

| Where | What |
|---|---|
| `packages/backend/src/plugins/appSecretsModel.ts` (+ test) | the rules: a Secret without values, origin, uses, state, the request to see a value; the declared secrets: the ConfigMap, the checks, the edit of the application file, who may set a value |
| `packages/backend/src/plugins/appSecretsStore.ts` | the record |
| `packages/backend/src/plugins/appSecrets.ts` | `GET /api/app-secrets?entity=`, `POST /api/app-secrets/show`; `POST /declared`, `DELETE /declared/:name`, `PUT /declared/:name/values/:key`, `GET /declared/pulls`, `POST /declared/pulls/:number/cancel` |
| `plugins/console/src/appSecrets.ts` (+ test) | the client, filters and figures |
| `plugins/console/src/components/secrets/EntitySecrets.tsx` | the tab |
| `plugins/console/src/messages/secrets.ts` | its texts (en, es) |
