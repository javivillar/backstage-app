# sbom-backend

The backend of the **SBOM** tab: the CycloneDX SBOM that the CI of an application attached to each of its images in
the registry (`oras attach`, artifact type `application/vnd.cyclonedx+json`), for the images a component runs
(annotation `refresquito.io/sbom-images`, written by the catalog of refresquito-services with the tag deployed).

For a **managed namespace** (Platform as a Service) the platform does not build the images: Harbor makes their SBOM on
push, in SPDX (artifact type `application/vnd.goharbor.harbor.sbom.v1`), and it is read when there is no CycloneDX one
(`spdx.ts`). The images are the ones that run now (plugin `managed-namespaces`, `GET /images?entity=`). Config:
`paas.harborHost` allows the images of its projects `app-*`, and `sbom.harborDockerConfig` is the credential to read them.
Harbor makes no SBOM for a multi-platform index.

- `GET /api/sbom/image?ref=<image>`: its summary (components, ecosystems, licenses, the Refresquito frameworks).
- `GET /api/sbom/image/raw?ref=<image>`: the document, CycloneDX or SPDX.
- `GET /api/sbom/compliance`: the CIS compliance of the nodes (operating system) for the page **CIS nodes**: the newest
  SCA scan of each node as the security exporter of wazuh-oneke (>= 0.25.0, USE-CASES.md Part M) scored it with the
  scope of the platform (`GET <sbom.vulnerabilitiesUrl>/compliance`): `{configured, nodes, stale, scope}`;
  `configured: false` when the exporter has it off (`manager.scaCis`). Kept 2 minutes.
- `GET /api/sbom/vulnerabilities?ref=<image>`: its vulnerabilities from Wazuh's daily image scan (Trivy), as the
  security exporter of wazuh-oneke serves them (`GET <sbom.vulnerabilitiesUrl>/vulnerabilities?digest=`, then
  `?image=`): `{configured, digest, scan}`; `scan` is null when the last run did not see the image. Kept 5 minutes.
  From wazuh-oneke 0.20.0 the scan carries the context Wazuh adds: per finding `epss`, `epss_pct`, `kev`,
  `kev_added`, `kev_due`, `kev_ransomware`, `first_seen`, `age_days`; per image `context` (`kev`, `epss_max`,
  `critical_fix_max_days`, `high_fix_max_days`...) and the `feeds` it was computed with. Passed through as is.
- `GET /api/sbom/release?ref=<owner/repo@tag>` and `/release/raw`: the same for the SBOM file (`*.cdx.json`) of a
  release of GitHub, for a library (annotation `refresquito.io/sbom-releases`), read with the token of
  `integrations.github`.

The fact retriever of the scorecard (`refresquitoSupplyChainFactRetriever`, `src/techInsights.ts`) reads the same
endpoints. From the context of Wazuh it only takes the maximum over the images of the application: `vulnContext`
(every image scanned, with context and the KEV feed), `knownExploited` (distinct CVEs of CISA KEV, -1 unknown),
`knownExploitedRansomware`, `knownExploitedIds`, `epssMax`, `criticalFixMaxDays`, `highFixMaxDays` (days the oldest
fixable one has been open, -1 none), and from the packages in use and the exposure of each image (wazuh-oneke I7):
`criticalFixInUseMaxDays`, `highFixInUseMaxDays` (only the findings in use or unknown), `knownExploitedInUse`,
`criticalNotInUse`, `criticalNetworkExposed`, `exposure` (the most exposed image). It also takes `osEndOfLife` (images whose OS is out of support, from Wazuh's scan) and, from the license policy
(`licenses.ts`, config `sbom.licenses`: `denied`, `ecosystems`, `ignore`) applied to each SBOM, `deniedLicenses` and
`unknownLicenses` (distinct dependencies of the application). From the quality report it also takes the code findings: `unauthenticatedEndpoints` (operations with no
authentication not declared public), `sastIssues` (Bandit HIGH + MEDIUM and the eslint rules of security) and
`secretsFound` (git history + images); -1 when the report does not say it. Before counting, it leaves out the findings of the active **security exceptions** of the commit
(`exceptions.ts`: the part `exceptions` of the quality report, checked against today's date — an exception that expired
since the CI does not apply) and the findings Wazuh marks `not_applicable` (kernel packages). Facts
`securityExceptions`, `securityExceptionsInvalid`, `securityExceptionsExpiring` (within 30 days),
`securityExceptionIds`. The SLA thresholds are checks of app-config (cnoe-oneke
`backstage.techInsights.sla`), not code.

It finds the SBOM with the referrers API of the registry, or in the tag `sha256-<hex>` that oras writes on a registry
without it. Signed-in users only; read only; only images under `sbom.allowedImages`.

```yaml
sbom:
  allowedImages: ['ghcr.io/javivillar/']
  dockerConfig: ${GHCR_DOCKERCONFIG}   # Docker config JSON with the pull credentials of the registry
  allowedReleases: ['javivillar/']     # only releases of these repositories
  # the security exporter of wazuh-oneke (0.19.0+); empty: the tab shows no vulnerabilities
  vulnerabilitiesUrl: http://wazuh-oneke-security-exporter.<prefix>wazuh-oneke.svc.cluster.local:9950
```
