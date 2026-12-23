#!/usr/bin/env bash
# Builds, tests, scans and pushes the image of Backstage on the host. The bases of the Dockerfile (Docker Hardened
# Images, dhi.io) are read from their copies in the Harbor of the platform, so no Docker Hub login is needed here or in
# GitHub. Each digest must be the one pinned in the Dockerfile.
#   scripts/release.sh                a commit that is on origin/main: ghcr.io/javivillar/refresquito-backstage:<sha>, with SBOM
#   scripts/release.sh --preview      any commit: tag preview-<sha>, for the console preview instance only
#   scripts/release.sh --dry-run      build, test and scan only
# BASES=<prefix> takes the bases from local images instead of Harbor (e.g. localhost/base), for --preview and --dry-run
# while Harbor does not have them yet. Each must be exactly the one the pinned digest names; this asks dhi.io, so regctl
# has to be logged in there.
# Needs podman, regctl, syft, trivy and `gh` logged in with the scope write:packages (gh auth refresh -s write:packages),
# and about 10 GB of free memory.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=refresquito-backstage; REPO=backstage-app; IMAGE=ghcr.io/javivillar/$NAME   # a private package
HARBOR=harbor.iaas.refresquito.io/common
REGCTL=${REGCTL:-$(command -v regctl || echo ~/claude/tools/regctl)}; TRIVY=${TRIVY:-$(command -v trivy || echo ~/claude/tools/trivy)}
SHA=$(git rev-parse HEAD); DRY=
case "${1:-}" in
  '') TAG=$SHA; git fetch -q origin main
      git merge-base --is-ancestor HEAD origin/main || { echo "HEAD is not on origin/main: merge first, or use --preview" >&2; exit 1; };;
  --preview) TAG=preview-$SHA;;
  --dry-run) TAG=dev; DRY=1;;
  *) echo "usage: release.sh [--preview | --dry-run]" >&2; exit 1;;
esac
[ -n "$DRY" ] || [ -z "$(git status --porcelain)" ] || { echo "commit first: the image must match a commit" >&2; exit 1; }
[ -z "${BASES:-}" ] || [ "$TAG" != "$SHA" ] || { echo "BASES is only for --preview and --dry-run" >&2; exit 1; }

args=()
for arg in NODE_DEV NODE BASE; do
  ref=$(sed -n "s/^ARG $arg=//p" Dockerfile); name=${ref#dhi.io/}; name=${name%@*}; digest=${ref#*@}
  if [ -n "${BASES:-}" ]; then
    want=$("$REGCTL" manifest get "$ref" --platform linux/amd64 --format '{{json .}}' | jq -r .config.digest)
    [ "sha256:$(podman image inspect -f '{{.Id}}' "$BASES/$name")" = "$want" ] || { echo "$BASES/$name is not $ref" >&2; exit 1; }
    args+=(--build-arg "$arg=$BASES/$name"); continue
  fi
  got=$("$REGCTL" image digest "$HARBOR/$name")
  [ "$got" = "$digest" ] || { echo "$HARBOR/$name is $got, the Dockerfile pins $digest: sync Harbor or update the pin" >&2; exit 1; }
  args+=(--build-arg "$arg=$HARBOR/$name@$digest")
done
podman build "${args[@]}" --label org.opencontainers.image.revision="$SHA" \
  --label "org.opencontainers.image.source=https://github.com/javivillar/$REPO" -t "$NAME:$TAG" .
bash tests/image-test.sh "$NAME:$TAG"

export TRIVY_CACHE_DIR=${TRIVY_CACHE_DIR:-$HOME/.cache/trivy-release}   # ~/.cache/trivy may belong to root
export TMPDIR=${RELEASE_TMPDIR:-$HOME/.cache}   # the image does not fit well in a /tmp that is memory
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
podman save -q -o "$work/image.tar" "$NAME:$TAG"
"$TRIVY" image --quiet --scanners vuln --input "$work/image.tar" --format json > "$work/trivy.json"
python3 - "$work/trivy.json" <<'P'
import collections, json, sys
found = [v for r in json.load(open(sys.argv[1])).get("Results", []) for v in r.get("Vulnerabilities") or []]
print("vulnerabilities:", dict(collections.Counter(v["Severity"] for v in found)))
critical = sorted({f'{v["VulnerabilityID"]} {v["PkgName"]} {v["InstalledVersion"]} (fixed in {v.get("FixedVersion") or "-"})' for v in found if v["Severity"] == "CRITICAL"})
if critical:
    sys.exit("critical, the quarantine of Harbor would hold the image:\n  " + "\n  ".join(critical))
P
rm -f "$work/image.tar"
[ -z "$DRY" ] || { echo "dry run: not pushed"; exit 0; }

gh auth token | podman login -u "$(gh api user --jq .login)" --password-stdin ghcr.io >/dev/null
gh auth token | "$REGCTL" registry login ghcr.io -u "$(gh api user --jq .login)" --pass-stdin >/dev/null
podman push -q --digestfile "$work/digest" "$NAME:$TAG" "docker://$IMAGE:$TAG"; digest=$(cat "$work/digest")
[ -n "$digest" ] || { echo "no digest from the push" >&2; exit 1; }
syft -q "registry:$IMAGE@$digest" -o cyclonedx-json > "$work/sbom.json"
"$REGCTL" artifact put --subject "$IMAGE@$digest" --artifact-type application/vnd.cyclonedx+json \
  --annotation "org.opencontainers.image.source=https://github.com/javivillar/$REPO" \
  --annotation "org.opencontainers.image.revision=$SHA" \
  -f "$work/sbom.json" --file-media-type application/vnd.cyclonedx+json
echo "pushed $IMAGE:$TAG ($digest), SBOM attached"
