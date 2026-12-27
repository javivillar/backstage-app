#!/usr/bin/env bash
# The image runs as the chart runs it, and tighter: read-only root, no capabilities, uid 65532. Backstage starts on a
# real PostgreSQL and serves the frontend; mkdocs builds a TechDocs site; the binary of the assistants starts.
#   ENGINE=docker bash tests/image-test.sh <image>
set -euo pipefail
IMAGE="${1:?usage: image-test.sh <image>}"; ENGINE="${ENGINE:-podman}"
PG="${PG:-docker.io/library/postgres:18-alpine}"
p=bs-test-$$; work=$(mktemp -d)
ok() { echo "ok: $1"; }
fail() { echo "FAIL: $1"; [ -z "${2:-}" ] || echo "$2" >&2; exit 1; }
trap '"$ENGINE" rm -f $p-pg $p-app >/dev/null 2>&1 || true; "$ENGINE" network rm $p >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
tight=(--read-only --tmpfs /tmp:mode=1777 --cap-drop ALL --security-opt no-new-privileges)
run() { "$ENGINE" run --rm --network none "${tight[@]}" -e HOME=/tmp -v "$work:/work:ro,z" "$IMAGE" "$@"; }

[ "$("$ENGINE" image inspect --format '{{.Config.User}}' "$IMAGE")" = 65532:65532 ] && ok "uid 65532" || fail "user"
for tool in sh bash apt-get g++ npm yarn kubectl cnoe; do
  ! run "$tool" --version >/dev/null 2>&1 || fail "$tool is in the image"
done; ok "no shell, compiler, apt, npm, kubectl or cnoe"

out=$(run node -e 'require("better-sqlite3")(":memory:").prepare("select 1").get(); console.log(process.version)' 2>&1) \
  && ok "the native module loads ($out)" || fail "a native module does not load" "$out"

# the engine of the software templates: it renders, and a template does not reach the process
out=$(run node -e 'const r=require("nunjitsu").createTemplateRenderer({}); const c={values:{n:"demo"}};
  if (r.render("${{ values.n | upper }}",c)!=="DEMO") throw new Error("wrong output");
  let leak=""; try { leak=r.render("${{ values.n.constructor.constructor(\"return process.version\")() }}",c) } catch {}
  if (String(leak).includes(process.version)) throw new Error("a template reaches the process")' 2>&1) \
  && ok "the template engine renders and stays inside" || fail "the template engine" "$out"

mkdir -p "$work/docs"; echo '# Hello' > "$work/docs/index.md"; printf 'site_name: t\nplugins: [techdocs-core]\n' > "$work/mkdocs.yml"
cat > "$work/app-config.yaml" <<'Y'
app: { baseUrl: 'http://localhost:7007' }
backend:
  baseUrl: http://localhost:7007
  listen: ':7007'
  database: { client: pg, connection: { host: '${POSTGRES_HOST}', port: 5432, user: postgres, password: x } }
Y
chmod -R a+rX "$work"
out=$(run mkdocs build -f /work/mkdocs.yml -d /tmp/site 2>&1) && ok "mkdocs builds a site" || fail "mkdocs" "$out"
out=$(run claude --version 2>&1) && ok "claude $out" || fail "claude" "$out"

"$ENGINE" network create $p >/dev/null
"$ENGINE" run -d --name $p-pg --network $p -e POSTGRES_PASSWORD=x "$PG" >/dev/null
for _ in $(seq 60); do "$ENGINE" exec $p-pg pg_isready -q -h 127.0.0.1 && break; sleep 1; done
"$ENGINE" run -d --name $p-app --network $p "${tight[@]}" -e HOME=/tmp -e POSTGRES_HOST=$p-pg -v "$work:/work:ro,z" "$IMAGE" \
  node packages/backend --config app-config.yaml --config /work/app-config.yaml >/dev/null
get() { "$ENGINE" exec $p-app node -e "fetch('http://localhost:7007$1').then(async r=>{const t=await r.text(); if(!r.ok) process.exit(1); console.log(t)}).catch(()=>process.exit(1))" 2>/dev/null; }
for i in $(seq 60); do
  get /.backstage/health/v1/readiness >/dev/null && break
  [ "$i" -lt 60 ] && [ "$("$ENGINE" inspect -f '{{.State.Running}}' $p-app)" = true ] || fail "Backstage does not start" "$("$ENGINE" logs --tail 40 $p-app 2>&1)"
  sleep 2
done; ok "Backstage is ready"
get / | grep -q '<div id="root"' && ok "the frontend is served" || fail "no frontend"
echo "all checks passed"
