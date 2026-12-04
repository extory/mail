#!/usr/bin/env bash
# Run from the production checkout after git pull. Only the PM2 app "mail" is touched.
set -euo pipefail
umask 077
APP_SKIP_TESTS=0
if [ "${1:-}" = "--skip-tests" ]; then APP_SKIP_TESTS=1; elif [ "$#" -gt 0 ]; then printf "Unknown deployment option\n" >&2; exit 2; fi
APP_REPO=$(cd "$(dirname "$0")/.." && pwd)
APP_REV=$(git -C "$APP_REPO" rev-parse --short HEAD)
APP_DEPLOY_DIR=$(mktemp -d "${APP_REPO%/*}/mail-deploy-${APP_REV}.XXXXXX")
APP_STAGE="$APP_DEPLOY_DIR/staging"
APP_BACKUP="$APP_DEPLOY_DIR/rollback"
mkdir -m 700 "$APP_STAGE" "$APP_BACKUP"
git -C "$APP_REPO" archive HEAD | tar -x -C "$APP_STAGE"
chmod 600 "$APP_REPO/.env.local"
install -m 600 "$APP_REPO/.env.local" "$APP_STAGE/.env.local"
chmod 700 "$APP_REPO/data" "$APP_STAGE/data"
find "$APP_REPO/data" -maxdepth 1 -type f -exec chmod 600 {} +

# Persist only process identities, never PM2 environment variables or secrets.
node - "$APP_BACKUP/other-services.json" <<'JS'
const fs=require('fs'),cp=require('child_process');
const processes=JSON.parse(cp.execFileSync('pm2',['jlist'],{encoding:'utf8'}));
fs.writeFileSync(process.argv[2],JSON.stringify(processes.filter(p=>p.name!=='mail').map(p=>({name:p.name,pid:p.pid,restarts:p.pm2_env.restart_time,status:p.pm2_env.status}))));
JS

# Build and test in a separate directory while the current mail app keeps running.
# The staging database is empty; it cannot send any existing scheduled campaigns.
(
  cd "$APP_STAGE"
  npm ci --no-audit
  if [ "$APP_SKIP_TESTS" = 0 ]; then npm audit --omit=dev; npm test; fi
  nice -n 10 npm run build
  if [ "$APP_SKIP_TESTS" = 0 ]; then node tests/security-http.cjs; fi
)
python3 - "$APP_REPO/data/mail.db" "$APP_BACKUP/mail.db" <<'PY'
import sqlite3,sys
source=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
target=sqlite3.connect(sys.argv[2])
source.backup(target)
target.close(); source.close()
PY
chmod 600 "$APP_BACKUP/mail.db"
APP_STOPPED=0
rollback() {
  if [ "$APP_STOPPED" = 1 ]; then
    pm2 stop mail || true
    for part in .next node_modules; do
      if [ -d "$APP_BACKUP/$part" ]; then
        if [ -e "$APP_REPO/$part" ]; then mv "$APP_REPO/$part" "$APP_DEPLOY_DIR/failed-${part#.}"; fi
        mv "$APP_BACKUP/$part" "$APP_REPO/$part"
      fi
    done
    pm2 startOrReload "$APP_REPO/ecosystem.config.js" --only mail --update-env
  fi
}
trap rollback ERR
pm2 stop mail
APP_STOPPED=1
for part in .next node_modules; do
  mv "$APP_REPO/$part" "$APP_BACKUP/$part"
  mv "$APP_STAGE/$part" "$APP_REPO/$part"
done
pm2 startOrReload "$APP_REPO/ecosystem.config.js" --only mail --update-env
node - "$APP_BACKUP/other-services.json" <<'JS'
const fs=require('fs'),cp=require('child_process'),assert=require('node:assert/strict');
(async()=>{
 let ready=false;
 for(let i=0;i<30;i++){
  try{const r=await fetch('http://127.0.0.1:3100/login');if(r.status===200){ready=true;break;}}catch{}
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 assert.ok(ready,'Mail health check failed');
 for(const route of ['/api/subscribers?page=1','/api/history?page=1','/api/statistics/debug']){
  assert.equal((await fetch('http://127.0.0.1:3100'+route)).status,401,route);
 }
 const before=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 const after=JSON.parse(cp.execFileSync('pm2',['jlist'],{encoding:'utf8'}));
 for(const expected of before){const actual=after.find(p=>p.name===expected.name);assert.ok(actual);assert.equal(actual.pid,expected.pid,expected.name);assert.equal(actual.pm2_env.restart_time,expected.restarts,expected.name);assert.equal(actual.pm2_env.status,expected.status,expected.name);}
 console.log('PASS: mail healthy; private APIs reject unauthenticated requests; other service process identities unchanged.');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
JS
APP_STOPPED=0
trap - ERR
pm2 save
printf 'Deployment completed. Protected rollback artifacts: %s\n' "$APP_BACKUP"
