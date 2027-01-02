# Cluster servers, phase 4: certificates by pull request, OpenBao in view

Date: 2027-01-02 · Status: waiting for the approval of the owner · Repos: opennebula (host), refresquito-images (core image),
backstage-app (console) · Comes from `2026-12-31-cluster-servers-admin-design.md` (section 6, phase 4), which stays in force where
this document says nothing. Smaller than phase 3: it uses the paths that phases 2 and 3 made.

## Intent

The last two components of the core server have no place in the console: nobody sees which certificates the CA of a cluster has
issued and when they end, nor whether its secret store is open. The lifetimes and names of the CA can only be changed by hand.

## Decided by the owner

- Every change of a server is a pull request (2026-12-31).
- **OpenBao is only shown** (2027-01-02, option A below). This replaces the "policies, sign-in roles" of the earlier design, section 3.

## Found while designing (read 2027-01-02)

1. **Who can write policies in OpenBao can read every secret**: a policy can give its writer anything. A permanent credential for
   it is the root token that the installation revokes on purpose.
2. OpenBao has a few fixed policies and roles, all made by `openbao-setup`. Nobody has asked to change one.
3. step-ca 0.31.0 writes in its log the names, the end date and the provisioner of each certificate it signs
   (`LogCertificate`, `api/api.go`). It has no command that lists them. The journal is rotated, so the list has to be kept.
4. **A shorter maximum breaks renewals.** step-ca refuses a request longer than the maximum, and `pki-oneke` asks for
   2160 h (90 days) in some of its certificates. They would fail weeks later, at their renewal.
5. **A free extra name can be the name of a server.** With `bao.<zone>.<programme>...` allowed, the cluster could pass for its
   own secret store.
6. `core-ca` writes the list of allowed names of the provisioner again each time it runs. It would remove the extra names.

## Goals

- The console says what the CA has issued, what ends soon and was not renewed, and when the CA itself ends.
- Lifetimes and extra names of the provisioner of the cluster change by pull request, and never break what is in use.
- The console says whether OpenBao is open, when it was last copied, when the credential of the bootstrap ends, and whether its
  policies are those of the image.

## Non-goals

- Revoking certificates. The keys of the CA, a new intermediate, the other provisioners (`acme`, `core-local`).
- Any change of OpenBao from the console or from git. Names or number of the secrets.
- Clusters without core server: the tabs say so, as Keycloak does.

## Anti-goals

- A certificate that stops renewing because of a change that looked right. A cluster that can take the name of a server.
- A green mark over something that is not known.

## Approaches, for OpenBao

| | How | Trade-off |
|---|---|---|
| **A. Only shown** (**chosen by the owner**) | the server reports; what is done by hand shows its commands | no credential with power; a change of policy needs a new image |
| B. By pull request, like the others | a permanent credential that writes policies | convenient; equal to a saved root token |
| C. In git, applied by hand | the holders of the keys run one command with a temporary token | safe; more to build, for a change nobody asks for. A can become C later |

For certificates there is one sensible way: the path of phases 2 and 3 (git → host → server). The server changes its own `ca.json`,
which root can already do, so no credential is needed.

## Design

### 1. The file

`configuration/server-config/<zone>-<programme>/ca.json`. Without it the CA stays as it is.

```json
{ "zone": "nato", "program": "sirtap", "component": "ca",
  "default_days": 30, "max_days": 90,
  "extra_names": ["intranet.nato.sirtap.iaas.refresquito.io"],
  "requested_by": "user:default/javi", "requested_at": "2027-01-02T12:00:00Z" }
```

- `max_days` 7 to 90; `default_days` 1 to `max_days`. The default is only for who asks for no length.
- `extra_names`: 16 at most, whole names, no wildcard, under `<zone>.<programme>.<domain>` of this cluster. **Refused: the name of
  any server or service of the host** (core, `keycloak`, `bao`, `ca`, `config`, backup, jump, and every VM name of the programme),
  and what the provisioner already allows (`platform.…`).
- It changes only the provisioner `cert-manager`. Taking the file out goes back to 30 and 90 days and no extra name.
- A certificate already issued stays valid until its end. The page says it beside the form.

### 2. The server (core image 0.1.9)

- `refresquito-ca-pull`, every 5 minutes, as the one of Keycloak: fetch, check again, apply, report. Its address comes from
  `CORE_CONFIG_URL`, which the servers already have: no new context and no new VM for it.
- It changes `ca.json` with the code of `refresquito-core-ca-provisioner`, tries it, reloads step-ca (no request is lost) and looks
  that the CA answers. If not, the file before comes back and the report says `failed`.
- **A shorter maximum waits** while a certificate in use was issued for longer: state `waiting`, with the names. Once they are issued
  again with a shorter life, it applies by itself.
- `core-ca` keeps the lifetimes and extra names that are there.
- **The list of certificates**: read from the journal of step-ca from where the last run stopped, kept in
  `/srv/core/stepca-issued.json` (root). Per name and provisioner only the newest; an ended one is kept 30 days. 500 in the report at most, those
  that end first, and the total. A certificate issued before this image appears when it is renewed: the page says since
  when the list counts.
- **OpenBao**, in the same report: not initialised, sealed or open, and since when; the last good copy; the end of its certificate. With the
  credential `core-backup`, which can now also **read** the text of the policies and the end date of the credential `bootstrap`: whether the
  policies are those of the image, any other policy by name, and days left. It reads no secret. This needs `core-secrets` once more;
  until then those lines say "not known: run core-secrets".

### 3. The host

- `serverconfig.py` knows `ca`; `gateway_server.py` serves `/ca.json` only to the core server and takes its report. `topology.json` carries **numbers
  and dates only**; the names of the certificates are read by the portal of that cluster and by the platform portal, as the people of phase 3.
- Every change is merged by a person. Nothing goes through port 8445.

### 4. The console: Cluster › Servers, two tabs more

- **Certificates**: when the intermediate CA ends; what ends soon; the table (name, asked by, ends, state); lifetimes and extra names with their
  form, only in the platform portal. "Ends soon" is less than a third of its life left: cert-manager should have renewed it.
- **OpenBao**: the state first. Sealed is a warning that says what stops working (new secrets and their refresh; what the applications already have
  goes on), with the commands for the key holders. Then last copy, credential, policies. **No button.**
- An old image, no report or a VM that is off: as section 5b of the earlier design. Not known is "—", never 0 or green. Texts EN and ES.

## Tests that must pass

- A shorter maximum with a longer certificate in use waits, and applies by itself after the renewal. The renewal never fails.
- A name of a server, a wildcard, another cluster and `platform.…` are refused on the console, the host and the server.
- A `ca.json` that step-ca does not take: the one before comes back and certificates are still signed.
- `core-ca` run after a change keeps it. A reboot with the host stopped keeps it.
- The list survives the rotation of the journal and a new VM on the same disk; the same certificate is not counted twice.
- OpenBao not initialised, sealed, open, and not answering: each is told apart. `core-backup` is refused when it reads a secret or writes a policy.
- No secret, key or certificate body in the report, the journal of the pull or the browser.
- The real step-ca and OpenBao of the image, in a VM; then a cluster.

## Limits

- A certificate signed while the log cannot be written is not in the list.
- "In use" is "not ended yet": a certificate that nobody uses any more can hold a shorter maximum for up to 90 days. The page shows which one.
- Who is root on the core server can change everything: this is a record of what is asked, not a defence against root.

## Left to the builder

Names of the files of the server, the exact texts, and whether the two pulls share their code.
