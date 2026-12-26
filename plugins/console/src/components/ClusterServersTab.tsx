import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../i18n';
import { useClusterPost } from '../post';
import { createBlock, gib, handSteps, hasServers, JUMP_MAX_CIDRS, JUMP_MAX_OPERATORS, jumpLists, landing, type LandCell, type LandChip, type LandRow, memoryShort, type OperatorRow, pickSize, SERVER_KINDS, serverAddresses, serverIfaces, serverNames, serverProgrammes, serverVmName, USUAL_SIZE, wazuhNotice, type Why } from '../servers';
import { MONO, type RqTokens, useRq } from '../theme/consoleTheme';
import type { ConsolePull, InfraView, ServerFile, ServerKind } from '../zone';
import { ChoiceCard } from './InterParts';
import { Card } from './NamespaceSections';
import { ResultNote, useChange } from './Requests';
import { EmptyState, Facts, Id } from './ui';

const gb = (mb?: number) => (typeof mb === 'number' ? `${Math.round(mb / 1024)} GB` : '—');
export const SERVERS_PAGE = '/console/infrastructure/servers';

/** How a chip of "Where it lands" is drawn: filled = what this pull request creates, solid = exists, dashed = not yet. */
const chipSx = (rq: RqTokens, chip: LandChip) => {
  if (chip === 'new') return { bgcolor: rq.data, color: rq.sheet, border: `1px solid ${rq.data}`, fontWeight: 600 };
  if (chip === 'planned') return { bgcolor: rq.sheet, color: rq.muted, border: `1px dashed ${rq.control}` };
  return { bgcolor: rq.sheet, color: rq.ink, border: `1px solid ${rq.control}` };
};
const LAND_COLS = ['router', 'cluster', 'core', 'backup', 'jump', 'ids'] as const;
/** The texts that each kind has of its own; the core and the backup server share theirs. */
const FORM_SUB: Record<ServerKind, string> = { core: 'srv.form.sub', backup: 'srv.form.sub', jump: 'srv.form.subJump', ids: 'srv.form.subIds' };
const LAND_SUB: Record<ServerKind, string> = { core: 'srv.land.sub', backup: 'srv.land.sub', jump: 'srv.land.subJump', ids: 'srv.land.subIds' };

/**
 * "Where it lands": one lane per network of the programme (its real subnet), and on it what the zone router, the
 * Kubernetes cluster, the core server, the backup server and the jump server have there, with the fixed address of each
 * interface. The network sensor has a column only when it is the one asked or it exists.
 */
export const ServerLanding = ({ id, rows, chosen }: { id: string; rows: LandRow[]; chosen?: ServerKind }) => {
  const { t } = useI18n();
  const rq = useRq();
  const cols = LAND_COLS.filter(col => col !== 'ids' || rows.some(r => r.ids));
  const grid = `190px repeat(${cols.length}, minmax(0, 1fr))`;
  const head = (col: (typeof LAND_COLS)[number]) => (col === 'router' || col === 'cluster' ? t(`srv.land.col.${col}`) : t(`srv.kind.${col}`));
  const text = (c: NonNullable<LandCell>) => [c.eth, c.address, t(c.key)].filter(Boolean).join(' · ');
  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      <Box sx={{ overflowX: 'auto', border: `1px solid ${rq.border}`, borderRadius: '8px' }}>
        <Box role="table" aria-label={t('srv.land.title')} sx={{ minWidth: cols.length > 5 ? 1050 : 900 }}>
          <Box role="row" sx={{ display: 'grid', gridTemplateColumns: grid, gap: 1, px: 1.5, py: 1.25, fontSize: 12, color: 'text.secondary', borderBottom: `1px solid ${rq.border}`, bgcolor: rq.raised }}>
            <span role="columnheader">{t('srv.land.network', { id })}</span>
            {cols.map(col => (
              <Box key={col} role="columnheader" sx={{ textAlign: 'center', ...(col === chosen ? { color: rq.ink, fontWeight: 600 } : {}) }}>
                {head(col)}
              </Box>
            ))}
          </Box>
          {rows.map((r, i) => (
            <Box key={r.role} role="row" sx={{ display: 'grid', gridTemplateColumns: grid, gap: 1, px: 1.5, alignItems: 'center', borderTop: i ? `1px solid ${rq.rule}` : 0 }}>
              <Box role="rowheader" sx={{ py: 1.25, display: 'grid', gap: 0.25, textAlign: 'left', fontWeight: 400 }}>
                <Box component="span" sx={{ fontWeight: 600 }}>
                  {t(`net.role.${r.role}`)}
                </Box>
                <Box component="span" sx={{ fontFamily: MONO, fontSize: 12, color: 'text.secondary' }}>
                  {r.cidr ?? '—'}
                </Box>
                <Box component="span" sx={{ fontSize: 11, color: 'text.secondary' }}>
                  {t(`srv.land.note.${r.role}`)}
                </Box>
              </Box>
              {cols.map(col => {
                const cell = r[col];
                return (
                  <Box key={col} role="cell" data-testid={`land-${r.role}-${col}`} sx={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch', py: 1, bgcolor: col === chosen ? rq.raised : 'transparent' }}>
                    {/* the lane of the network: an isolated one (no leg on the router) in the warning colour */}
                    <Box aria-hidden sx={{ position: 'absolute', left: -4, right: -4, top: '50%', height: 3, mt: '-1px', borderRadius: '2px', bgcolor: r.isolated ? rq.warning : rq.data, opacity: 0.35 }} />
                    {cell && (
                      <Box component="span" title={t(`srv.land.chip.${cell.chip}`)} data-chip={cell.chip} sx={{ position: 'relative', display: 'inline-block', maxWidth: '100%', px: 1, py: 0.5, borderRadius: '8px', fontSize: 12, lineHeight: '16px', textAlign: 'center', overflowWrap: 'anywhere', ...chipSx(rq, cell.chip) }}>
                        {text(cell)}
                      </Box>
                    )}
                  </Box>
                );
              })}
            </Box>
          ))}
        </Box>
      </Box>
      <Typography variant="caption" color="text.secondary">
        {t('srv.land.legend')}
      </Typography>
    </Box>
  );
};

/**
 * Marketplace › Cluster servers: the core server, the backup server, the jump server and the network sensor of one
 * programme, by pull request. Fixed image, the size from the policy of the host (and, for a jump server, its
 * administrator networks and operators); one of each per programme, so a card that cannot be asked says why.
 */
export const ClusterServersTab = ({ view, allowed, files, pulls, wanted, onDone, onSegregations }: {
  view: InfraView; allowed: boolean; files: ServerFile[]; pulls: ConsolePull[]; wanted: { zone?: string; programme?: string }; onDone: () => void; onSegregations: () => void;
}) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const { note, busy, run } = useChange(onDone);
  const [form, setForm] = useState({ target: wanted.zone && wanted.programme ? `${wanted.zone}/${wanted.programme}` : '', kind: 'core' as ServerKind, cpu: '', memory: '', data: '', vault: '', cidrs: [''], ops: [{ name: '', key: '' }] as OperatorRow[] });
  if (!hasServers(view)) {
    return (
      <Card title={t('nav.clusterServers')}>
        <EmptyState title={t('srv.older')}>{t('srv.olderWhy')}</EmptyState>
      </Card>
    );
  }
  const all = serverProgrammes(view);
  const ready = all.filter(x => x.ready);
  if (!ready.length) {
    return (
      <Card title={t('nav.clusterServers')}>
        <EmptyState
          title={t('srv.tab.noTarget')}
          action={
            <Button variant="outlined" onClick={onSegregations}>
              {t('srv.tab.createSeg')}
            </Button>
          }
        >
          {t('srv.tab.noTargetWhy')}
        </EmptyState>
      </Card>
    );
  }
  const p = ready.find(x => x.id === form.target) ?? ready[0];
  const blocks = Object.fromEntries(SERVER_KINDS.map(k => [k, createBlock(view, p, k, files, pulls)])) as Record<ServerKind, Why | undefined>;
  // the kind chosen when it can be asked, else the first other one, else none (every card says why)
  const kind = [form.kind, ...SERVER_KINDS].find(k => !blocks[k]);
  const policy = kind ? view.servers?.policy[kind] : undefined;
  const pick = (k: ServerKind) => {
    setForm(f => ({ ...f, kind: k, cpu: '', memory: '', data: '', vault: '' }));
    setTimeout(() => document.getElementById('create-server')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 0);
  };
  const usual = kind ? USUAL_SIZE[kind] : USUAL_SIZE.core;
  const cpu = policy ? pickSize(form.cpu, policy.cpu, usual.cpu) : undefined;
  const memory = policy ? pickSize(form.memory, policy.memoryMb, usual.memoryMb) : undefined;
  const data = policy ? pickSize(form.data, policy.dataGb, usual.dataGb) : undefined;
  // where the protected copies of a backup server go: a choice only when the host offers more than one place
  const vaults = kind === 'backup' ? policy?.vault ?? [] : [];
  const vault = vaults.find(x => x === form.vault) ?? (vaults.includes('disk') ? 'disk' : vaults[0]);
  const vm = kind ? serverVmName(p.zone, p.program, kind) : '';
  const at = serverAddresses(p.nets, policy?.address, kind);
  const cidr = (role: string) => p.nets.find(n => n.role === role)?.cidr ?? '—';
  // the two lists of a jump server: rows of the form, what is wrong in each, what is sent
  const lists = jumpLists(form.cidrs, form.ops);
  const setCidr = (i: number, v: string) => setForm(f => ({ ...f, cidrs: f.cidrs.map((c, j) => (j === i ? v : c)) }));
  const setOp = (i: number, v: Partial<OperatorRow>) => setForm(f => ({ ...f, ops: f.ops.map((o, j) => (j === i ? { ...o, ...v } : o)) }));
  const facts: Record<ServerKind, Array<[string, string]>> = {
    core: [[t('srv.fact.ca'), t('srv.fact.caWhat')], [t('srv.fact.secrets'), t('srv.fact.secretsWhat')], [t('srv.fact.identity'), t('srv.fact.identityWhat')]],
    backup: [[t('srv.fact.store'), t('srv.fact.storeWhat')], [t('srv.fact.clients'), t('srv.fact.clientsWhat')], [t('srv.fact.cert'), t('srv.fact.certWhat')]],
    jump: [[t('srv.fact.access'), t('srv.fact.accessWhat')], [t('srv.fact.operators'), t('srv.fact.operatorsWhat')], [t('srv.fact.towards'), t('srv.fact.towardsWhat')]],
    ids: [[t('srv.fact.watches'), t('srv.fact.watchesWhat', { pub: cidr('public') })], [t('srv.fact.alerts'), t('srv.fact.alertsWhat')], [t('srv.fact.rules'), t('srv.fact.rulesWhat')]],
  };
  const reach: Record<ServerKind, string[]> = {
    core: [t('srv.reach.core.services', { id: p.id, priv: cidr('private'), pub: cidr('public'), common: cidr('common') }), t('srv.reach.ssh', { admin: cidr('admin') }), t('srv.reach.core.others')],
    backup: [t('srv.reach.backup.s3', { backup: cidr('backup') }), t('srv.reach.ssh', { admin: cidr('admin') }), t('srv.reach.backup.common')],
    jump: [t('srv.reach.jump.ssh', { address: at.public ?? '—' }), t('srv.reach.jump.admin', { admin: cidr('admin'), id: p.id }), t('srv.reach.jump.others')],
    ids: [t('srv.reach.ssh', { admin: cidr('admin') }), t('srv.reach.backup.common'), t('srv.reach.ids.copy')],
  };
  const free = view.capacity?.freeMemoryMb;
  const room = typeof free !== 'number' || (memory ?? 0) <= free;
  // a sensor that does not fit is not asked, so its two amounts must not read the same
  const amounts = kind === 'ids' && !room && typeof free === 'number' ? memoryShort(memory ?? 0, free) : { need: gib(memory ?? 0), free: gb(free) };
  const sized = cpu !== undefined && memory !== undefined && data !== undefined;
  const kept = kind ? p.keptDisks.find(d => d.kind === 'data' && d.server === kind) : undefined;
  const notice = kind === 'ids' ? wazuhNotice(view, p) : undefined;
  const kindName = kind ? t(`srv.kind.${kind}`) : '';
  const label = (x: (typeof all)[number]) => [x.id, x.test ? t('prog.test') : '', x.cluster ? t('srv.tab.hasCluster', { cluster: x.cluster }) : t('srv.tab.noCluster'), x.ready ? '' : t('srv.tab.waiting')].filter(Boolean).join(' · ');
  return (
    <>
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField select size="small" label={t('srv.tab.for')} value={p.id} onChange={e => setForm(f => ({ ...f, target: e.target.value }))} sx={{ minWidth: 280 }}>
          {all.map(x => (
            <MenuItem key={x.id} value={x.id} disabled={!x.ready}>
              {label(x)}
            </MenuItem>
          ))}
        </TextField>
        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 320px' }}>
          {t('srv.tab.intro')}
        </Typography>
      </Box>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))' }}>
        {SERVER_KINDS.map(k => {
          const why = blocks[k];
          return (
            <Box key={k} data-testid={`server-card-${k}`} sx={{ display: 'grid' }}>
              <ChoiceCard
                title={t(`srv.kind.${k}`)}
                badge={t(k === 'ids' ? 'srv.perProgramme' : 'srv.perCluster')}
                desc={
                  <>
                    <Box component="span" sx={{ display: 'block', color: 'text.secondary', mb: 0.5 }}>
                      {t(`srv.products.${k}`)}
                    </Box>
                    {t(`srv.desc.${k}`)}
                  </>
                }
                foot={
                  <>
                    {t('img.image')} <Id>{view.servers?.policy[k]?.image ?? '—'}</Id>
                  </>
                }
                chosen={k === kind}
                disabled={why ? t(why.key, why.vars) : undefined}
                action={t('srv.pick')}
                onPick={() => pick(k)}
              />
            </Box>
          );
        })}
      </Box>
      <Box id="create-server" />
      {!kind && <Typography color="text.secondary">{t('srv.tab.nothing', { id: p.id })}</Typography>}
      {kind && policy && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 3fr) minmax(0, 2fr)' }, alignItems: 'start' }}>
          <Card title={kind === 'ids' ? t('srv.form.titleIds', { id: p.id }) : t('srv.form.title', { kind: kindName.toLowerCase(), id: p.id })} sub={t(FORM_SUB[kind])}>
            {!allowed && <Typography variant="body2" color="text.secondary">{t('srv.form.onlyAdmin')}</Typography>}
            <Box
              component="form"
              onSubmit={e => {
                e.preventDefault();
                if (cpu === undefined || memory === undefined || data === undefined) return;
                if (kind === 'jump' && !lists.ok) return;
                // the two lists go as JSON text: the backend hands every field as text
                const jump: Record<string, string> = kind === 'jump' ? { admin_cidrs: JSON.stringify(lists.adminCidrs), operators: JSON.stringify(lists.ops) } : {};
                const body = { zone: p.zone, program: p.program, kind, cpu, memory_mb: memory, data_gb: data, ...(kind === 'backup' && vault ? { vault } : {}), ...jump };
                run(() => post('/infra/servers', body), a => t('srv.opened', { n: a.pull?.number ?? '', name: vm }));
              }}
              sx={{ display: 'grid', gap: 2 }}
            >
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', alignItems: 'start' }}>
                <TextField size="small" label={t('srv.form.image')} value={policy.image} InputProps={{ readOnly: true }} sx={{ gridColumn: '1 / -1' }} />
                <TextField select size="small" label="vCPU" value={cpu ?? ''} onChange={e => setForm(f => ({ ...f, cpu: String(e.target.value) }))}>
                  {policy.cpu.map(x => (
                    <MenuItem key={x} value={x}>
                      {x}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField select size="small" label={t('cluster.memory')} value={memory ?? ''} onChange={e => setForm(f => ({ ...f, memory: String(e.target.value) }))}>
                  {policy.memoryMb.map(x => (
                    <MenuItem key={x} value={x}>
                      {gib(x)}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField select size="small" label={t(kind === 'ids' ? 'srv.form.system' : 'srv.form.data')} value={data ?? ''} onChange={e => setForm(f => ({ ...f, data: String(e.target.value) }))}>
                  {policy.dataGb.map(x => (
                    <MenuItem key={x} value={x}>
                      {x} GB
                    </MenuItem>
                  ))}
                </TextField>
                {vaults.length > 1 && (
                  <TextField select size="small" label={t('srv.form.vault')} value={vault ?? ''} onChange={e => setForm(f => ({ ...f, vault: e.target.value }))} sx={{ gridColumn: '1 / -1' }}>
                    {vaults.map(x => (
                      <MenuItem key={x} value={x}>
                        {t(`srv.vault.${x}`)}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              </Box>
              {kind === 'backup' && vaults.length <= 1 && (
                <Typography variant="body2" color={vault ? 'text.secondary' : 'error'} data-testid="server-vault">
                  {vault ? t(`srv.vault.only.${vault}`) : t('srv.vault.none')}
                </Typography>
              )}
              {kind === 'jump' && (
                <>
                  <Box sx={{ display: 'grid', gap: 1 }} data-testid="jump-cidrs">
                    <Typography variant="h6" component="h3" sx={{ fontSize: 14, fontWeight: 600 }}>
                      {t('srv.jump.cidrs.title')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t('srv.jump.cidrs.help')}
                    </Typography>
                    {form.cidrs.map((c, i) => {
                      const why = lists.cidrs[i];
                      return (
                        <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'start' }}>
                          <TextField size="small" label={t('srv.jump.cidr.label', { n: i + 1 })} value={c} onChange={e => setCidr(i, e.target.value)} placeholder="203.0.113.10 · 198.51.100.0/24" error={!!why} helperText={why ? t(why.key, why.vars) : undefined} sx={{ flex: '1 1 auto' }} inputProps={{ spellCheck: false }} />
                          <Button size="small" onClick={() => setForm(f => ({ ...f, cidrs: f.cidrs.length > 1 ? f.cidrs.filter((_, j) => j !== i) : [''] }))} aria-label={t('srv.jump.removeCidr', { n: i + 1 })} sx={{ mt: 0.5 }}>
                            {t('srv.jump.remove')}
                          </Button>
                        </Box>
                      );
                    })}
                    <Box>
                      <Button size="small" variant="outlined" disabled={form.cidrs.length >= JUMP_MAX_CIDRS} onClick={() => setForm(f => ({ ...f, cidrs: [...f.cidrs, ''] }))}>
                        {t('srv.jump.addCidr')}
                      </Button>
                    </Box>
                  </Box>
                  <Box sx={{ display: 'grid', gap: 1 }} data-testid="jump-operators">
                    <Typography variant="h6" component="h3" sx={{ fontSize: 14, fontWeight: 600 }}>
                      {t('srv.jump.ops.title')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t('srv.jump.ops.help')}
                    </Typography>
                    {form.ops.map((o, i) => {
                      const why = lists.operators[i] ?? {};
                      return (
                        <Box key={i} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '180px minmax(0, 1fr) auto' }, alignItems: 'start' }}>
                          <TextField size="small" label={t('srv.jump.op.label', { n: i + 1 })} value={o.name} onChange={e => setOp(i, { name: e.target.value })} error={!!why.name} helperText={why.name ? t(why.name.key, why.name.vars) : undefined} inputProps={{ spellCheck: false, autoCapitalize: 'none' }} />
                          <TextField size="small" label={t('srv.jump.key.label', { n: i + 1 })} value={o.key} onChange={e => setOp(i, { key: e.target.value })} placeholder="ssh-ed25519 AAAA… name@laptop" error={!!why.key} helperText={why.key ? t(why.key.key, why.key.vars) : undefined} inputProps={{ spellCheck: false, style: { fontFamily: MONO, fontSize: 12 } }} />
                          <Button size="small" onClick={() => setForm(f => ({ ...f, ops: f.ops.length > 1 ? f.ops.filter((_, j) => j !== i) : [{ name: '', key: '' }] }))} aria-label={t('srv.jump.removeOp', { n: i + 1 })} sx={{ mt: 0.5 }}>
                            {t('srv.jump.remove')}
                          </Button>
                        </Box>
                      );
                    })}
                    <Box>
                      <Button size="small" variant="outlined" disabled={form.ops.length >= JUMP_MAX_OPERATORS} onClick={() => setForm(f => ({ ...f, ops: [...f.ops, { name: '', key: '' }] }))}>
                        {t('srv.jump.addOperator')}
                      </Button>
                    </Box>
                  </Box>
                </>
              )}
              <Facts labelWidth={220} items={facts[kind]} />
              {notice && (
                <Typography variant="body2" color="text.secondary" data-testid="ids-wazuh">
                  {t(notice.key, notice.vars)}
                </Typography>
              )}
              <Box sx={{ display: 'grid', gap: 1 }}>
                <Box sx={{ display: 'flex', gap: 1.25, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <Typography variant="h6" component="h3" sx={{ fontSize: 14, fontWeight: 600 }}>
                    {t('srv.land.title')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t(LAND_SUB[kind])}
                  </Typography>
                </Box>
                <ServerLanding id={p.id} rows={landing(view, p, kind)} chosen={kind} />
                <Typography variant="caption" color="text.secondary">
                  {t(`srv.land.foot.${kind}`, { id: p.id })}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
                <Button type="submit" variant="contained" disabled={busy || !allowed || !sized || (kind === 'backup' && !vault) || (kind === 'jump' && !lists.ok) || (kind === 'ids' && !room)}>
                  {t('vmr.openPr')}
                </Button>
                <Typography variant="body2" color={room ? 'text.secondary' : 'error'} data-testid="server-fit">
                  {t('srv.name')} <Id>{vm}</Id> · {t(room ? 'srv.fits' : 'srv.noRoom', amounts)}
                </Typography>
              </Box>
              {kind === 'jump' && lists.list.length > 0 && (
                <Typography variant="body2" color="text.secondary" data-testid="jump-lists">
                  {lists.list.map(w => t(w.key, w.vars)).join(' ')}
                </Typography>
              )}
            </Box>
            <ResultNote note={note} />
          </Card>
          <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
            <Card title={t('srv.creates.title')}>
              <Facts
                labelWidth={110}
                items={[
                  [t('srv.creates.vm'), <Id key="vm">{vm}</Id>],
                  [t('srv.size'), `${cpu ?? '—'} vCPU · ${gib(memory ?? 0)}`],
                  [t('srv.disks'), `${t(`srv.creates.disks.${kind}`, { gb: data ?? '—' })}${vault === 'disk' ? t('srv.creates.vaultDisk', { gb: data ?? '—' }) : ''}`],
                  ...serverIfaces(kind).map(i => [`${i.eth} ${t(`net.role.${i.role}`)}`, i.role === 'span' ? t('srv.span.noAddress') : <Id key={i.eth}>{at[i.role] ?? '—'}</Id>] as [ReactNode, ReactNode]),
                  [t('srv.dns'), <Id key="dns">{serverNames(policy, p.zone, p.program, view.domain).join(' · ') || '—'}</Id>],
                ]}
              />
              {kept && (
                <Typography variant="caption" color="text.secondary">
                  {t('srv.creates.kept', { name: kept.name, gb: kept.gb })}
                </Typography>
              )}
            </Card>
            <Card title={t('srv.reach.title')}>
              <Box component="ul" sx={{ m: 0, pl: 2.25, display: 'grid', gap: 0.5 }}>
                {reach[kind].map(x => (
                  <li key={x}>{x}</li>
                ))}
              </Box>
            </Card>
            <Card title={t('srv.steps.title')} sub={t(`srv.steps.auto.${kind}`)}>
              <Box component="ol" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.5 }}>
                {handSteps(kind).map(s => (
                  <li key={s.key}>{t(s.key, { zone: p.zone, program: p.program, address: at.public ?? '—' })}</li>
                ))}
              </Box>
              <Typography variant="caption" color="text.secondary">
                <Link to={SERVERS_PAGE}>{t('srv.steps.seePage')}</Link>
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t(`srv.steps.order.${kind}`, { id: p.id })}
              </Typography>
            </Card>
          </Box>
        </Box>
      )}
    </>
  );
};
