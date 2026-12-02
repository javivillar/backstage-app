# Copies and recoveries on demand

The tab **Data continuity** of an application of the frameworks (an instance of a business application: Python or
Spring) lets whoever may change the protection plans ask for a copy of that application now, and recover a backup
as a copy next to it. Every request is a pull request; nothing happens until it is merged.

| In the tab | What it is |
|---|---|
| **Copy now** | What a snapshot and a backup are for, and the buttons that ask for one |
| **Changes asked for** | The pull requests opened from this tab and where each one stands (`PendingChanges`) |
| **Recovery points** | The copies on demand are drawn with a ring |
| **Copies on demand** | The copies the application keeps, with their reason, who asked, until when; **Recover** and **Delete** |
| **Recoveries** | The backups brought back as a copy, and the namespace where each copy is |

## How it works

```
form ──▶ POST /api/protection/apps/<app>/copies | recoveries        (DELETE …/copies/<id> to delete)
     ──▶ pull request on the services repository: protection-requests/<cluster>/<id>.yaml
     ──merge──▶ Argo CD applies the file ──▶ the chart protection-oneke carries it out
```

- A request is a ConfigMap with `request.json` (`id`, `kind` snapshot | backup | recover, `app`, `reason`, `askedBy`,
  `keepDays`, `databaseDump`, `store` second (a backup that goes to the second store; no field for the main one), `backup`, and for a recovery `place` copy | here and `snapshot`). The backend writes it (`protectionModel.ts`, `requestFile`); the chart
  checks it again before doing anything.
- The branch of a request is `console/datacopy-<app>--<time>`: `GET /api/protection/copies/pulls` lists them all and
  the card of each application shows its own.
- What the tab shows comes from the cluster, not from GitHub: the request ConfigMaps, the ConfigMap
  `protection-requests-status` the chart writes, and the Longhorn snapshots, Velero backups and restores they created.
  A request accepted but not started yet is **waiting**; one the chart refused is **failed** with its reason.
- `GET /api/protection` only carries `requests` (limit, days offered, path) when the chart of the cluster carries
  requests out (protection-oneke 0.2.0 or later); without it the tab is as before.
- Deleting is a pull request too: it removes the file, and the chart deletes the snapshots, the backup or the
  recovered namespace. A new request also removes the files of the same application that already expired.

## Recovering

| Where | From | What happens |
|---|---|---|
| **A copy next to it** | a backup | A second, private application (`<application>-recovered`) with the data of that moment; the one in use is not touched; deleted after `requests.recoveredDays` |
| **In place** | a backup, or a snapshot taken on demand | The application itself goes back: a copy of the data of now is taken, the application is stopped (its Argo CD application paused), its volumes brought back, and it is started again |

In place asks for the name of the application before opening the pull request, and what was written after that moment
is lost. While the chart runs it, the tab shows its step (copying the data of now, stopping, bringing the data back,
starting). If it fails half way the chart says where it stopped and where the data of before are.

## Limits

- Who may ask: the groups that may change the protection plans (`protection.groups`, `console.actions.groups`,
  `backstage-admin`).
- `requests.limit` copies per application (5), the days offered by `requests.keep`, one recovered copy at a time.
- One recovery of an application at a time; a recovered copy has to be deleted before asking for another one.
- Only the tab of an application instance shows this; the pages of Data continuity and the platform services do not.

Chart side: `charts/protection-oneke/INSTALL.md` of the services repository, "Copies and recoveries on demand".
