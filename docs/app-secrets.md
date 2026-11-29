# Secrets of an application

The tab **Secrets** of a business application in the console: which secrets it has in its namespace, where each one
comes from, which workloads read it and how old it is. A value stays hidden until someone who may see it asks for it,
says why, and that is recorded.

Console: the page of a business application that runs in this cluster (`/console/entity/default/component/<name>`),
group **Secure › Secrets** (`/secrets`). The classic catalogue page is not changed. It is a read-only tab: it creates,
changes and rotates nothing.

- [What it shows](#what-it-shows)
- [Where a secret comes from](#where-a-secret-comes-from)
- [State](#state)
- [Seeing a value](#seeing-a-value)
- [Who may see what](#who-may-see-what)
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

## State

| State | When |
|---|---|
| Not synchronised | its `ExternalSecret` is not `Ready`; the message of External Secrets is shown |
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

## The record

Table `secret_views` in the database of the plugin `app-secrets`: when, who, the entity, the namespace, the secret,
the value's name, the reason and the result (`shown` or `refused`). Never the value. Rows are only added; the ones
older than 730 days are deleted once a day. The tab lists the last 90 days of its namespace (at most 200 rows).

Without a database the plugin gives no value at all (HTTP 503): a value never leaves without its row.

## What the portal may read

The service account of Backstage has **no** cluster-wide permission on Secrets. Each application chart gives it a
Role in the namespace of its application (refresquito-services, `python-app-oneke` and `spring-app-oneke`,
`portal.secrets`): `get` and `list` on `secrets` and on `externalsecrets`. So the portal can read the secrets of the
business applications and of nothing else — not the secret store, not Keycloak, not the platform services.

Listing Secrets returns their values to the backend; it keeps the names and drops the rest before answering
(`secretOf`, tested). The values of the list never reach a browser or a log.

## Settings

`app-config`, all optional:

| Key | Default | What |
|---|---|---|
| `appSecrets.groups` | none | groups that may see values of every application, besides `backstage-admin` |
| `appSecrets.productionLifecycles` | `[production]` | `spec.lifecycle` values for which the form says "a production value" |

## When something is wrong

| What you see | Why | What to do |
|---|---|---|
| "The portal may not read the secrets of `<ns>`" | no Role for Backstage in that namespace | upgrade the application to a chart with `portal.secrets` (python-app-oneke 0.30.0, spring-app-oneke 0.11.0) and check it is not turned off |
| No tab Secrets | the entity is not a business application, or has no `backstage.io/kubernetes-namespace` | — |
| "…so who uses each secret may be incomplete" | ExternalSecrets or a kind of workload could not be listed | the Role of the chart, or the ClusterRole of Backstage (cnoe-oneke) |
| **Show** disabled for an owner, with a note about the database | the plugin has no database | see the log of Backstage at start (`app-secrets:`) |
| A generated secret shows "Written by the chart" | the chart runs in manual mode (`db.passwordMode: manual`) | expected |

## Limits

- Read only: no rotation and no editing. To change a value, change where it comes from.
- The values shown are not kept anywhere by the portal, but a browser that showed one had it in memory for up to
  30 seconds, and the clipboard keeps what **Copy** put there.
- The reason is free text; nobody approves it. It is evidence afterwards, not a gate.
- The record is not yet part of Control and evidence.

## Code and tests

| Where | What |
|---|---|
| `packages/backend/src/plugins/appSecretsModel.ts` (+ test) | the rules: a Secret without values, origin, uses, state, the request to see a value |
| `packages/backend/src/plugins/appSecretsStore.ts` | the record |
| `packages/backend/src/plugins/appSecrets.ts` | `GET /api/app-secrets?entity=`, `POST /api/app-secrets/show` |
| `plugins/console/src/appSecrets.ts` (+ test) | the client, filters and figures |
| `plugins/console/src/components/secrets/EntitySecrets.tsx` | the tab |
| `plugins/console/src/messages/secrets.ts` | its texts (en, es) |
