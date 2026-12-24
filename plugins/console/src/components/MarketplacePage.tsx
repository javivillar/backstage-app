import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ListSubheader from '@mui/material/ListSubheader';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n';
import { componentKinds, componentName, componentTitle, kindOf, overLimits, policyComponents, RESERVED_NAMES, segregations, siteRole } from '../interconnection';
import { useClusterPost } from '../post';
import { programmeLimit, programmeNetworks } from '../programmeNetworks';
import { hasCatalogue, programmeOf, programmeRows, programmesOf, testProgramme } from '../programmes';
import { type ConsolePull, type InfraView, type NodeImage, pullKind, SCALE_LIMITS, useInfra, useVmRequests, useZone } from '../zone';
import { InfraFrame, ProfileCard, ReconcileCard, roomFinding } from './InfraPages';
import { ClusterPortalTab } from './ClusterPortalTab';
import { ClusterServersTab } from './ClusterServersTab';
import { ChoiceCard, SitePill } from './InterParts';
import { Card } from './NamespaceSections';
import { NetworksPreview } from './NetworkParts';
import { ProgrammeCard } from './ProgrammeParts';
import { RequestsTable, ResultNote, useChange } from './Requests';
import { EmptyState, Id } from './ui';
import { PageTabs, useTab } from './ZoneInventoryPages';

const gb = (mb?: number) => (typeof mb === 'number' ? `${Math.round(mb / 1024)} GB` : '—');
const gib = (mb: number) => `${Math.round((mb / 1024) * 10) / 10} GiB`;
const PROGRAM_NAME = /^[a-z0-9][a-z0-9-]{0,30}$/;
const TABS = ['segregations', 'servers', 'clusters', 'components', 'portal'] as const;
/** The programme picker of tab 1 beyond the catalogue: a laboratory programme, or a typed name. */
const PICK_TEST = '*test';
const PICK_FREE = '*';
/** What another screen asked the Marketplace to start with (Programmes › Create, the hint of tab 2). */
type Wanted = { zone?: string; programme?: string };
type Asked = 'programme' | 'landing' | 'integration';
const ASKED: Asked[] = ['programme', 'landing', 'integration'];

/** What the requests list of the marketplace covers: segregations, cluster servers, clusters and interconnection components. */
export const isMarketRequest = (p: ConsolePull) => /^console\/(seg|segdel|server|serverdel|cluster|clusterdel)-/.test(p.branch) || / component$/.test(pullKind(p));

/** Tab 1: a programme, or the landing zone or the integration zone of a zone (one or the other), by pull request. */
const SegregationsTab = ({ view, allowed, wanted, onDone }: { view: InfraView; allowed: boolean; wanted: Wanted; onDone: () => void }) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const { note, busy, run } = useChange(onDone);
  const role = siteRole(view);
  const [kind, setKind] = useState<Asked>('programme');
  const [form, setForm] = useState({ zone: wanted.zone ?? '', program: '', pick: wanted.programme ?? '' });
  const catalog = view.catalog ?? [];
  const z = catalog.find(c => c.name === (form.zone || catalog.find(x => x.enabled)?.name)) ?? catalog[0];
  // with a programme catalogue the programme is chosen from the ones of the zone; a test programme or another name is typed
  const offered = hasCatalogue(view) ? programmesOf(view, z?.name ?? '') : [];
  const exists = (n: string) => !!z?.programs.some(p => p.name === n);
  const free = offered.filter(p => !exists(p.name));
  const pick = [form.pick, free[0]?.name, PICK_FREE].find(v => v === PICK_TEST || v === PICK_FREE || free.some(p => p.name === v)) ?? PICK_FREE;
  const typed = !hasCatalogue(view) || pick === PICK_TEST || pick === PICK_FREE;
  const test = hasCatalogue(view) && pick === PICK_TEST;
  const programme = typed ? form.program : pick;
  const name = kind === 'programme' ? programme : kind;
  // a zone is one side of the interconnection: once it has a landing zone or an integration zone, neither is offered
  const held = z?.programs.map(p => kindOf(p.name, p.kind)).find(k => k === 'landing' || k === 'integration');
  const fits = (k: Asked) => k === 'programme' || !held;
  const whyNot = (k: Asked) => (held === k ? t('ic.seg.taken', { id: `${z?.name}/${k}` }) : t('ic.seg.other', { zone: z?.name ?? '', kind: t(`ic.seg.${held ?? 'landing'}`).toLowerCase() }));
  const taken = !!z?.programs.some(p => p.name === name);
  const reserved = kind === 'programme' && RESERVED_NAMES.includes(name);
  // a typed name that the catalogue has in this zone is chosen from the list, with its description
  const listed = kind === 'programme' && typed && offered.some(p => p.name === name);
  const nameOk = kind !== 'programme' || (PROGRAM_NAME.test(name) && !reserved && !listed);
  const first = !!z && z.programs.length === 0;
  const hasCommon = !!z?.programs.some(p => kindOf(p.name, p.kind) === 'common');
  const next = z ? Math.max(0, ...z.programs.map(p => p.n ?? 0)) + 1 : undefined;
  const n = next !== undefined && first ? next + 1 : next;
  // five ranges of 50 fit the third octet of the zone block: a zone holds at most 50 programmes
  const limit = programmeLimit(z);
  const full = n !== undefined && n > limit;
  const choose = (k: Asked) => {
    setKind(k);
    setTimeout(() => document.getElementById('create-segregation')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 0);
  };
  let help = `${z?.name ?? '…'}/${name || '…'} · n=${n ?? '?'}${z && !z.enabled ? ` · ${t('ic.seg.enables')}` : ''}`;
  if (taken) help = t('ic.seg.taken', { id: `${z?.name}/${name}` });
  else if (reserved) help = t('ic.seg.reserved', { name });
  else if (listed) help = t('prog.pick.inCatalogue', { id: `${z?.name}/${name}` });
  else if (name && !nameOk) help = t('ic.seg.badName');
  else if (full) help = t('net.seg.full', { zone: z?.name ?? '', max: limit });
  const card = kind === 'programme' && z && !typed ? programmeRows(view).find(r => r.zone === z.name && r.name === pick && !r.test) : undefined;
  let common = t('ic.seg.noCommon', { zone: z?.name ?? '…' });
  if (first) common = t('ic.seg.first', { zone: z?.name ?? '…' });
  else if (hasCommon) common = t('ic.seg.hasCommon', { zone: z?.name ?? '…' });
  return (
    <>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <SitePill role={role} />
        <Typography color="text.secondary">{t(`ic.site.${role}.what`)}</Typography>
      </Box>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))' }}>
        {ASKED.map(k => (
          <ChoiceCard
            key={k}
            title={t(`ic.seg.${k}`)}
            badge={k === 'programme' ? undefined : t('nav.interconnection')}
            badgeTone="info"
            desc={t(`ic.seg.${k}.desc`)}
            foot={t(`ic.seg.${k}.creates`)}
            chosen={kind === k && fits(k)}
            disabled={fits(k) ? undefined : whyNot(k)}
            action={t('ic.seg.pick')}
            onPick={() => choose(k)}
          />
        ))}
      </Box>
      <Box id="create-segregation" />
      <Card title={t('ic.seg.formTitle', { kind: t(`ic.seg.${kind}`).toLowerCase() })} sub={t('ic.seg.formSub')}>
        {!allowed && <Typography variant="body2" color="text.secondary">{t('infra.onlyAdminSeg')}</Typography>}
        <Box
          component="form"
          onSubmit={e => {
            e.preventDefault();
            run(() => post('/infra/segregations', { zone: z?.name ?? '', program: name, kind, ...(test && kind === 'programme' ? { test: true } : {}) }), a => t('infra.segOpened', { n: a.pull?.number ?? '', target: `${z?.name}/${name}` })).then(ok => ok && setForm(f => ({ ...f, program: '', pick: '' })));
          }}
          sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', alignItems: 'start' }}
        >
          <TextField select size="small" label={t('shell.zone')} value={z?.name ?? ''} onChange={e => setForm(f => ({ ...f, zone: e.target.value, pick: '' }))}>
            {catalog.map(c => (
              <MenuItem key={c.name} value={c.name}>
                {c.label ?? c.name} ({c.name}){hasCatalogue(view) ? ` · ${t('prog.pick.zoneProgrammes', { n: programmesOf(view, c.name).length })}` : ''}{c.enabled ? '' : ` · ${t('ic.reserved').toLowerCase()}`}
              </MenuItem>
            ))}
          </TextField>
          {kind === 'programme' && hasCatalogue(view) && (
            <TextField select size="small" label={t('zone.programme')} value={pick} onChange={e => setForm(f => ({ ...f, pick: e.target.value, program: '' }))} helperText={typed ? undefined : help} sx={{ gridColumn: { md: 'span 2' } }}>
              {free.length > 0 && <ListSubheader>{t('prog.pick.ofZone', { zone: z?.label ?? z?.name ?? '' })}</ListSubheader>}
              {free.map(p => (
                <MenuItem key={p.name} value={p.name}>
                  {p.name} — {p.title}
                </MenuItem>
              ))}
              {offered.length > free.length && <ListSubheader>{t('prog.pick.created')}</ListSubheader>}
              {offered.filter(p => exists(p.name)).map(p => (
                <MenuItem key={p.name} value={p.name} disabled>
                  {p.name} — {p.title} · {t('prog.pick.already')}
                </MenuItem>
              ))}
              <ListSubheader>{t('prog.pick.other')}</ListSubheader>
              <MenuItem value={PICK_TEST}>{t('prog.pick.test')}</MenuItem>
              <MenuItem value={PICK_FREE}>{t('prog.pick.free')}</MenuItem>
            </TextField>
          )}
          {kind === 'programme' && typed && (
            <TextField size="small" label={hasCatalogue(view) ? t('prog.pick.name') : t('zone.programme')} required value={form.program} onChange={e => setForm(f => ({ ...f, program: e.target.value.toLowerCase() }))} error={!!form.program && (!nameOk || taken)} helperText={help} />
          )}
          {kind !== 'programme' && <TextField size="small" label={t('ic.seg.fixedName')} value={kind} disabled error={taken} helperText={help} />}
          <Button type="submit" variant="contained" disabled={busy || !allowed || !z || !name || !nameOk || taken || full || !fits(kind)} sx={{ justifySelf: 'start' }}>
            {t('vmr.openPr')}
          </Button>
        </Box>
        {kind === 'programme' && hasCatalogue(view) && typed && (
          <Typography variant="body2" color="text.secondary">
            {t(test ? 'prog.pick.testHint' : 'prog.pick.freeHint')}
          </Typography>
        )}
        {card && <ProgrammeCard row={card} />}
        {kind === 'programme' && test && z && <ProgrammeCard row={testProgramme(z.name, name || '…')} />}
        <Typography variant="body2" color="text.secondary">
          {common}
          {kind !== 'programme' && ` ${t('ic.seg.oneZone', { kind: t(`ic.seg.${kind}`).toLowerCase() })}`}
        </Typography>
        {z && <NetworksPreview zone={z.name} name={name} kind={kind} n={n} commonN={first ? next : undefined} at={{ block: z.block, vlanBase: z.vlanBase }} max={limit} />}
        <ResultNote note={note} />
      </Card>
    </>
  );
};

/** Tab 2: the OneKE profiles; a new cluster in a programme segregation by pull request. */
const ClustersTab = ({ view, allowed, asked, wanted, onSegregation, onDone }: { view: InfraView; allowed: boolean; asked: Set<string>; wanted: Wanted; onSegregation: (w: Wanted) => void; onDone: () => void }) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const { note, busy, run } = useChange(onDone);
  const [form, setForm] = useState({ target: wanted.zone && wanted.programme ? `${wanted.zone}/${wanted.programme}` : '', zone: wanted.zone ?? '', profile: '', workers: '', masters: '', image: '' });
  const pick = (name: string) => {
    setForm(f => ({ ...f, profile: name }));
    // the form is under the cards: bring it into view
    setTimeout(() => document.getElementById('create-cluster')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 0);
  };
  const profiles = view.kubernetes?.profiles ?? [];
  const profile = profiles.find(p => p.name === (form.profile || view.kubernetes?.defaultProfile)) ?? profiles[0];
  // only a programme has a Kubernetes cluster: not common, a landing zone or an integration zone
  const targets = (view.catalog ?? []).flatMap(z => z.programs.filter(p => p.declared && !p.cluster && kindOf(p.name, p.kind) === 'programme' && !asked.has(`${z.name}/${p.name}`)).map(p => `${z.name}/${p.name}`));
  // with a programme catalogue: the zone first, then its programmes (ready, needing a segregation, with a cluster)
  const cat = hasCatalogue(view);
  const catalog = view.catalog ?? [];
  const zone = catalog.find(c => c.name === (form.zone || form.target.split('/')[0] || targets[0]?.split('/')[0])) ?? catalog.find(c => c.enabled) ?? catalog[0];
  const zn = zone?.name ?? '';
  const inZone = (zone?.programs ?? []).filter(p => p.declared && kindOf(p.name, p.kind) === 'programme');
  const busyOf = (name: string) => inZone.find(p => p.name === name)?.cluster ?? (asked.has(`${zn}/${name}`) ? t('prog.cluster.asked') : undefined);
  const titled = (name: string) => [name, programmeOf(view, zn, name)?.title].filter(Boolean).join(' — ');
  const groups: Array<{ label: string; items: Array<{ name: string; text: string; disabled?: boolean }> }> = cat
    ? [
        { label: t('prog.cluster.ready'), items: inZone.filter(p => !p.test && !busyOf(p.name) && programmeOf(view, zn, p.name)).map(p => ({ name: p.name, text: `${p.name} — ${programmeOf(view, zn, p.name)?.title}` })) },
        { label: t('prog.cluster.need'), items: programmesOf(view, zn).filter(p => !inZone.some(x => x.name === p.name)).map(p => ({ name: p.name, text: `${p.name} — ${p.title}` })) },
        { label: t('prog.cluster.have'), items: inZone.filter(p => busyOf(p.name)).map(p => ({ name: p.name, text: `${titled(p.name)} · ${p.cluster ? t('prog.cluster.has', { name: p.cluster }) : busyOf(p.name)}`, disabled: true })) },
        { label: t('prog.cluster.tests'), items: inZone.filter(p => p.test && !busyOf(p.name)).map(p => ({ name: p.name, text: p.name })) },
        { label: t('prog.cluster.others'), items: inZone.filter(p => !p.test && !busyOf(p.name) && !programmeOf(view, zn, p.name)).map(p => ({ name: p.name, text: p.name })) },
      ].filter(g => g.items.length)
    : [];
  const choices = groups.flatMap(g => g.items.filter(i => !i.disabled));
  const chosen = choices.find(i => `${zn}/${i.name}` === form.target) ?? choices[0];
  const picked = chosen ? `${zn}/${chosen.name}` : '';
  const target = cat ? picked : form.target || targets[0] || '';
  const [tz, tp] = target.split('/');
  // a programme of the catalogue without a segregation is shown, never created from here: two steps, as before
  const segregated = !cat || targets.includes(target);
  const row = cat && target ? programmeRows(view).find(r => r.zone === tz && r.name === tp) : undefined;
  // the nodes of a new cluster have an interface on the backup and admin networks: the host may not have created them yet
  const targetZone = catalog.find(c => c.name === tz);
  const targetLive = view.zones.find(x => x.name === tz)?.programs.find(p => p.name === tp);
  const targetNets = targetLive ? programmeNetworks(tz, tp, 'programme', targetLive.networks, { n: targetZone?.programs.find(p => p.name === tp)?.n, block: targetZone?.block, vlanBase: targetZone?.vlanBase }) : [];
  const waitsNets = targetNets.some(x => x.state === 'pending' && (x.role === 'backup' || x.role === 'admin'));
  const options: ReactNode[] = groups.flatMap(g => [
    <ListSubheader key={`g-${g.label}`}>{g.label}</ListSubheader>,
    ...g.items.map(i => (
      <MenuItem key={i.name} value={`${zn}/${i.name}`} disabled={i.disabled}>
        {i.text}
      </MenuItem>
    )),
  ]);
  // a profile without workers (minimal) runs everything on its masters: it takes masters, never workers
  const mastersOnly = profile?.counts.worker === 0;
  const workers = mastersOnly || form.workers === '' ? undefined : Number(form.workers);
  const masters = !mastersOnly || form.masters === '' ? undefined : Number(form.masters);
  // the node images the host offers (OS + Kubernetes version): a choice only when there is more than one
  const images = view.kubernetes?.nodeImages ?? [];
  const image = images.length > 1 ? images.find(i => i.name === form.image) ?? images.find(i => i.name === profile?.nodeImage) ?? images.find(i => i.default) ?? images[0] : undefined;
  const imageLabel = (i: NodeImage) => [i.os, i.kubernetes && `Kubernetes ${i.kubernetes}`].filter(Boolean).join(' · ') || i.name;
  const need = profile
    ? profile.memoryMb + ((workers ?? profile.counts.worker) - profile.counts.worker) * profile.roles.worker.memory_mb + ((masters ?? profile.counts.master) - profile.counts.master) * profile.roles.master.memory_mb
    : 0;
  const free = view.capacity?.freeMemoryMb;
  return (
    <>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))' }}>
        {profiles.map(p => (
          <ProfileCard key={p.name} p={p} free={free} picked={p.name === profile?.name} onPick={() => pick(p.name)} />
        ))}
      </Box>
      <Box id="create-cluster" />
      <Card title={t('infra.createCluster')} sub={`${t('infra.createClusterSub')}${cat ? ` ${t('prog.cluster.chooseZone')}` : ''} ${t('ic.cluster.onlyProgrammes')}`}>
        {!allowed && <Typography variant="body2" color="text.secondary">{t('infra.onlyAdminCluster')}</Typography>}
        {!cat && targets.length === 0 ? (
          <Typography color="text.secondary">{t('ic.cluster.noTarget')}</Typography>
        ) : (
          <Box
            component="form"
            onSubmit={e => {
              e.preventDefault();
              run(() => post('/infra/clusters', { zone: tz, program: tp, profile: profile?.name ?? '', ...(image ? { node_image: image.name } : {}), ...(workers !== undefined ? { workers } : {}), ...(masters !== undefined ? { masters } : {}) }), a => t('infra.clusterOpened', { n: a.pull?.number ?? '', target }));
            }}
            sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', alignItems: 'start' }}
          >
            {cat ? (
              <Box sx={{ gridColumn: '1 / -1', display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: 'minmax(200px, 1fr) minmax(200px, 2fr)' } }}>
                <TextField select size="small" label={t('shell.zone')} value={zn} onChange={e => setForm(f => ({ ...f, zone: e.target.value, target: '' }))}>
                  {catalog.map(c => (
                    <MenuItem key={c.name} value={c.name}>
                      {c.label ?? c.name} ({c.name}) · {t('prog.pick.zoneProgrammes', { n: programmesOf(view, c.name).length })}{c.enabled ? '' : ` · ${t('ic.reserved').toLowerCase()}`}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField select size="small" label={t('zone.programme')} value={target} onChange={e => setForm(f => ({ ...f, target: e.target.value }))} helperText={choices.length ? undefined : t('prog.cluster.nothing')}>
                  {options}
                </TextField>
              </Box>
            ) : (
              <TextField select size="small" label={t('zone.programme')} value={target} onChange={e => setForm(f => ({ ...f, target: e.target.value }))}>
                {targets.map(x => (
                  <MenuItem key={x} value={x}>
                    {x}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField select size="small" label={t('infra.profile')} value={profile?.name ?? ''} onChange={e => setForm(f => ({ ...f, profile: e.target.value }))}>
              {profiles.map(p => (
                <MenuItem key={p.name} value={p.name}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            {image && (
              <TextField select size="small" label={t('infra.nodeImage')} value={image.name} onChange={e => setForm(f => ({ ...f, image: e.target.value }))} helperText={t('infra.nodeImageHelp')}>
                {images.map(i => (
                  <MenuItem key={i.name} value={i.name}>
                    {imageLabel(i)}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {mastersOnly ? (
              <TextField
                size="small"
                type="number"
                label={t('infra.masters')}
                value={form.masters}
                placeholder={String(profile?.counts.master ?? '')}
                onChange={e => setForm(f => ({ ...f, masters: e.target.value }))}
                inputProps={{ min: 1, max: SCALE_LIMITS.masters }}
                helperText={`${t('infra.mastersOnly')}${masters !== undefined && masters % 2 === 0 ? ` ${t('infra.mastersOdd')}` : ''} ${t('infra.needs', { need: gb(need), free: gb(free) })}`}
                error={(typeof free === 'number' && need > free) || (masters !== undefined && !(Number.isInteger(masters) && masters >= 1 && masters <= SCALE_LIMITS.masters))}
              />
            ) : (
              <TextField
                size="small"
                type="number"
                label={t('infra.workers')}
                value={form.workers}
                placeholder={String(profile?.counts.worker ?? '')}
                onChange={e => setForm(f => ({ ...f, workers: e.target.value }))}
                inputProps={{ min: 0, max: SCALE_LIMITS.workers }}
                helperText={t('infra.needs', { need: gb(need), free: gb(free) })}
                error={typeof free === 'number' && need > free}
              />
            )}
            <Button type="submit" variant="contained" disabled={busy || !allowed || !profile || !target || !segregated || (typeof free === 'number' && need > free)} sx={{ justifySelf: 'start' }}>
              {t('vmr.openPr')}
            </Button>
          </Box>
        )}
        {cat && target && !segregated && (
          <Typography variant="body2" color="text.secondary">
            {t(zone?.enabled ? 'prog.cluster.noSeg' : 'prog.cluster.noSegReserved', { id: target, zone: zn })}{' '}
            <Button variant="text" size="small" onClick={() => onSegregation({ zone: tz, programme: tp })} sx={{ textTransform: 'none', p: 0, minWidth: 0, verticalAlign: 'baseline' }}>
              {t('prog.cluster.goStep1')}
            </Button>
            {t('prog.cluster.thenBack')}
          </Typography>
        )}
        {cat && target && segregated && (
          <Typography variant="body2" color="text.secondary">
            {t('prog.cluster.adds', { file: `${tz}-${tp}` })}
          </Typography>
        )}
        {row && <ProgrammeCard row={row} />}
        {target && segregated && (
          <Typography data-testid="cluster-ifaces" variant="body2" color="text.secondary">
            {t('net.cluster.ifaces')}
            {waitsNets && ` ${t('net.cluster.waitNets', { id: target })}`}
          </Typography>
        )}
        <ResultNote note={note} />
      </Card>
    </>
  );
};

/** Tab 3: APISIX + Coraza, SFTPGo, Kafka or GitLab + Harbor in a landing or integration zone, the ClamAV server in the
 * common segregation of a zone: fixed image, sized from the policy. */
const ComponentsTab = ({ view, onSegregations }: { view: InfraView; onSegregations: () => void }) => {
  const { t, has } = useI18n();
  const post = useClusterPost();
  const req = useVmRequests();
  const { note, busy, run } = useChange(req.reload);
  const [form, setForm] = useState({ zone: '', component: '', traffic: '', cpu: '', memory: '', disk: '' });
  const policy = req.data?.policy;
  // the zones that can hold components (the kinds of the policy: landing, integration, common) and that OpenNebula
  // already has (applied)
  const kinds = componentKinds(policy);
  const zones = segregations(view).filter(s => (kinds.length ? kinds : ['landing', 'integration']).includes(s.kind));
  const ready = zones.filter(s => s.live);
  const names = policyComponents(policy);
  if (req.loading && !req.data) return <Typography color="text.secondary">{t('ic.comp.reading')}</Typography>;
  if (!names.length) {
    return (
      <Card title={t('ic.comp.title')}>
        <EmptyState title={t('ic.comp.unavailable')}>{req.error ?? t('ic.comp.unavailableWhy')}</EmptyState>
      </Card>
    );
  }
  if (!ready.length) {
    return (
      <Card title={t('ic.comp.title')}>
        <EmptyState
          title={t(zones.length ? 'ic.comp.zoneNotApplied' : 'ic.comp.noZone', { id: zones[0]?.id ?? '' })}
          action={
            zones.length ? undefined : (
              <Button variant="outlined" onClick={onSegregations}>
                {t('ic.comp.createZone')}
              </Button>
            )
          }
        >
          {t('ic.comp.noZoneWhy')}
        </EmptyState>
      </Card>
    );
  }
  const zone = ready.find(s => s.id === form.zone) ?? ready[0];
  const offered = (c: string) => policy!.components![c].kinds.includes(zone.kind);
  const component = names.find(c => c === form.component && offered(c)) ?? names.find(offered) ?? names[0];
  const spec = policy!.components![component];
  // what was chosen when the policy offers it, else the usual value, else the smallest
  const num = (asked: string, list: number[], usual: number) => [Number(asked), usual].find(x => list.includes(x)) ?? list[0];
  // only APISIX has a traffic to choose: undefined for the rest
  const traffic = spec.traffic?.find(x => x === form.traffic) ?? spec.traffic?.[0];
  const cpu = num(form.cpu, spec.cpu, 2);
  const memory = num(form.memory, spec.memory_mb, 4096);
  const disk = num(form.disk, spec.disk_gb, spec.disk_gb[0]);
  const files = req.data?.vms ?? [];
  const inPulls = (req.data?.pulls ?? []).flatMap(p => p.branch.match(new RegExp(`^console/vm-new-${zone.zone}-${zone.name}-(.+)-[0-9a-z]+$`))?.[1] ?? []);
  const name = componentName([...files.filter(v => v.zone === zone.zone && v.program === zone.name).map(v => v.name), ...inPulls], component, traffic);
  // a service of the zone (one_per_zone: the ClamAV server) that the zone already has, in git or asked
  const taken = !!spec.one_per_zone && (files.some(v => v.zone === zone.zone && v.component === component) || inPulls.some(x => x.startsWith(`${component}-`)));
  const over = overLimits(policy!.component_limits, files, zone.zone, zone.name, { cpu, memory_mb: memory });
  const free = view.capacity?.freeMemoryMb;
  const room = typeof free !== 'number' || memory <= free;
  const limits = policy!.component_limits;
  const pick = (c: string) => {
    setForm(f => ({ ...f, component: c }));
    setTimeout(() => document.getElementById('create-component')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 0);
  };
  const allowed = !!req.data?.allowed;
  let fit = over.length ? t('ic.comp.over', { what: over.join(', ') }) : t(room ? 'ic.comp.fits' : 'ic.comp.noRoom', { need: gib(memory), free: gb(free) });
  if (taken) fit = t('ic.comp.onePerZone', { title: componentTitle(component), zone: zone.zone });
  // where a component that does not fit the chosen segregation goes
  const onlyIn = (k: string[]) => {
    if (k.includes('landing') && k.includes('integration')) return 'ic.comp.landingOrIntegrationOnly';
    if (k.includes('landing')) return 'ic.comp.landingOnly';
    return k.includes('integration') ? 'ic.comp.integrationOnly' : 'ic.comp.commonOnly';
  };
  const title = spec.traffic?.length ? `${componentTitle(component)} + Coraza (${(traffic ?? '').toUpperCase()})` : componentTitle(component);
  return (
    <>
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField select size="small" label={t('ic.comp.createIn')} value={zone.id} onChange={e => setForm(f => ({ ...f, zone: e.target.value }))} sx={{ minWidth: 240 }}>
          {ready.map(s => (
            <MenuItem key={s.id} value={s.id}>
              {s.id} · {t(`ic.kind.${s.kind}`)}
            </MenuItem>
          ))}
        </TextField>
        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 320px' }}>
          {t('ic.comp.zoneHint')}
        </Typography>
      </Box>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))' }}>
        {names.map(c => (
          <ChoiceCard
            key={c}
            title={c === 'apisix' ? 'APISIX + Coraza' : componentTitle(c)}
            desc={has(`ic.comp.${c}.desc`) ? t(`ic.comp.${c}.desc`) : c}
            foot={
              <>
                {t('img.image')} <Id>{policy!.components![c].image}</Id>
              </>
            }
            chosen={c === component}
            disabled={offered(c) ? undefined : t(onlyIn(policy!.components![c].kinds))}
            action={t('ic.comp.pick')}
            onPick={() => pick(c)}
          />
        ))}
      </Box>
      <Box id="create-component" />
      <Card title={t('ic.comp.formTitle')} sub={t('ic.comp.formSub')}>
        {!allowed && <Typography variant="body2" color="text.secondary">{t('ic.comp.onlyAdmin')}</Typography>}
        <Typography sx={{ fontWeight: 500 }}>{t('ic.comp.newIn', { title, zone: zone.id })}</Typography>
        <Box
          component="form"
          onSubmit={e => {
            e.preventDefault();
            run(
              () => post('/zone/vms', { zone: zone.zone, program: zone.name, component, ...(traffic ? { traffic } : {}), cpu, memory_mb: memory, disk_gb: disk }),
              a => t('ic.comp.opened', { n: a.pull?.number ?? '', name, zone: zone.id }),
            );
          }}
          sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', alignItems: 'start' }}
        >
          <TextField size="small" label={t('ic.comp.image')} value={spec.image} InputProps={{ readOnly: true }} sx={{ gridColumn: '1 / -1' }} />
          {spec.traffic?.length ? (
            <TextField select size="small" label={t('ic.comp.traffic')} value={traffic} onChange={e => setForm(f => ({ ...f, traffic: e.target.value }))}>
              {spec.traffic.map(x => (
                <MenuItem key={x} value={x}>
                  {has(`ic.traffic.${x}`) ? t(`ic.traffic.${x}`) : x.toUpperCase()}
                </MenuItem>
              ))}
            </TextField>
          ) : null}
          <TextField select size="small" label="vCPU" value={cpu} onChange={e => setForm(f => ({ ...f, cpu: String(e.target.value) }))}>
            {spec.cpu.map(x => (
              <MenuItem key={x} value={x}>
                {x}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('cluster.memory')} value={memory} onChange={e => setForm(f => ({ ...f, memory: String(e.target.value) }))}>
            {spec.memory_mb.map(x => (
              <MenuItem key={x} value={x}>
                {gib(x)}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('ic.comp.disk')} value={disk} onChange={e => setForm(f => ({ ...f, disk: String(e.target.value) }))}>
            {spec.disk_gb.map(x => (
              <MenuItem key={x} value={x}>
                {x} GB
              </MenuItem>
            ))}
          </TextField>
          <Button type="submit" variant="contained" disabled={busy || !allowed || over.length > 0 || taken} sx={{ justifySelf: 'start' }}>
            {t('vmr.openPr')}
          </Button>
        </Box>
        <Typography variant="body2" color={over.length || !room || taken ? 'error' : 'text.secondary'}>
          {t('ic.comp.name')} <Id>{`vm-${zone.zone}-${zone.name}-${name}`}</Id> ·{' '}
          {fit}
          {limits && ` · ${t('ic.comp.limits', { vms: limits.vms ?? '—', cpu: limits.cpu ?? '—', mem: limits.memory_mb ? gib(limits.memory_mb) : '—' })}`}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t('ic.comp.quota')}
        </Typography>
        <ResultNote note={note} />
      </Card>
    </>
  );
};

/** Platform › Marketplace: everything the platform creates, in build order, each one a pull request. */
export const MarketplacePage = () => {
  const infra = useInfra();
  const zone = useZone();
  const vms = useVmRequests();
  const { t } = useI18n();
  const [tab, setTab] = useTab(TABS);
  // Programmes › Create arrives with ?zone=&programme=; the hint of tab 2 sends to tab 1 with the same
  const [params] = useSearchParams();
  const [wanted, setWanted] = useState<Wanted>({ zone: params.get('zone') ?? undefined, programme: params.get('programme') ?? undefined });
  const reload = () => {
    infra.reload();
    zone.reload();
  };
  return (
    <InfraFrame title={t('nav.marketplace')} crumb={t('nav.marketplace')} sub={t('ic.market.sub')} finding={v => roomFinding(v, t)}>
      {view => (
        <>
          <PageTabs label={t('nav.marketplace')} tab={tab} onChange={setTab} tabs={TABS.map((k, i) => [k, `${i + 1} · ${t(`ic.market.tab.${k}`)}`])} />
          {tab === 'segregations' && <SegregationsTab key={`${wanted.zone}/${wanted.programme}`} view={view} allowed={!!infra.data?.allowed} wanted={wanted} onDone={reload} />}
          {tab === 'servers' && (
            <ClusterServersTab key={`${wanted.zone}/${wanted.programme}`} view={view} allowed={!!infra.data?.allowed} files={infra.data?.servers ?? []} pulls={infra.data?.pulls ?? []} wanted={wanted} onDone={reload} onSegregations={() => setTab('segregations')} />
          )}
          {tab === 'clusters' && (
            <ClustersTab
              view={view}
              allowed={!!infra.data?.allowed}
              asked={new Set((infra.data?.clusters ?? []).map(c => `${c.zone}/${c.program}`))}
              wanted={wanted}
              onSegregation={w => {
                setWanted(w);
                setTab('segregations');
              }}
              onDone={reload}
            />
          )}
          {tab === 'components' && <ComponentsTab view={view} onSegregations={() => setTab('segregations')} />}
          {tab === 'portal' && <ClusterPortalTab key={`${wanted.zone}/${wanted.programme}`} view={view} infra={infra} wanted={wanted} onDone={reload} onClusters={() => setTab('clusters')} />}
          {/* the tab of the portals has its own card of requests: they are in another repository */}
          {tab !== 'portal' && (
            <Card title={t('infra.requests')} sub={t('ic.market.requestsSub')}>
              <RequestsTable open={[...(infra.data?.pulls ?? []), ...(vms.data?.pulls ?? [])]} merged={[...(infra.data?.merged ?? []), ...(vms.data?.merged ?? [])]} reconcile={view.reconcile} only={isMarketRequest} />
            </Card>
          )}
          <ReconcileCard status={view.reconcile} />
        </>
      )}
    </InfraFrame>
  );
};
