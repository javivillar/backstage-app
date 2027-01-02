import { Link, Progress } from '@backstage/core-components';
import Alert from '@mui/material/Alert';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { type Form, instance, type Named, namespaceOf, PaasError, type PaasView, type Size, type Stage, STAGES, usePaas, usePaasCall, useRepositoryCheck } from '../../paas';
import { useRq } from '../../theme/consoleTheme';
import { FormCard, StepsBar } from '../businessMap/formParts';
import { Flow } from '../Flow';
import { Card } from '../NamespaceSections';
import { EmptyState, Facts, Id, Pill, TitleRow } from '../ui';
import { BLOCKS, CLASSIFICATIONS, type Draft, draftOf, emptyDraft, FORMATS, formOfDraft, PLANS, problemsOf, sizeText, STEPS, stepOf, TIERS, toggleStage } from './paasFormModel';
import { Choices } from './parts';
import { RepositoryNotice } from './RepositoryNotice';

const TWO = { display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 } as const;
const titleOf = (items: Named[], name: string) => items.find(i => i.name === name)?.title ?? name;

/** The place the application will have, and its names, while the form is written. */
const Side = ({ d, view, changing }: { d: Draft; view: PaasView; changing: boolean }) => {
  const { t } = useI18n();
  const rq = useRq();
  const name = d.name || '…';
  const box = (title: string, id: string, strong = false) => (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', border: `1px solid ${strong ? rq.data : rq.border}`, bgcolor: rq.raised, borderRadius: '6px', px: 1.25, py: 0.75 }}>
      <Box component="b" sx={{ fontWeight: 600 }}>{title}</Box>
      <Id>{id}</Id>
    </Box>
  );
  const arrow = (text: string) => <Typography variant="caption" color="text.secondary" align="center" component="div">↓ {text}</Typography>;
  const list = (items: string[]) => <Box sx={{ display: 'grid' }}>{items.map(i => <Id key={i}>{i}</Id>)}</Box>;
  return (
    <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
      <Card title={t('paas.get')}>
        <Box sx={{ display: 'grid', gap: 0.5 }}>
          {box(t('paas.get.repo'), d.path || '…')}
          {arrow(t('paas.get.digest'))}
          {box('Harbor', `app-${name}`, true)}
          {arrow(t('paas.get.sign'))}
          {box('Namespace', t('paas.get.stages', { size: d.size, n: d.stages.length }), true)}
        </Box>
      </Card>
      <Card title={t('paas.names')}>
        <Facts
          labelWidth={90}
          items={[
            ['Namespace', list(d.stages.map(s => namespaceOf(view.cluster ?? '', name, s)))],
            [t('paas.names.address'), d.web ? list(d.stages.map(s => `https://${instance(name, s)}.${view.domain}`)) : t('paas.none')],
            ['Harbor', <Id key="h">{`app-${name}`}</Id>],
            ['Argo CD', <Id key="a">{`app-${name}`}</Id>],
          ]}
        />
      </Card>
      {!changing && (
        <Card title={t('paas.after')}>
          <Box component="ol" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.75 }}>
            {[1, 2, 3, 4].map(i => <li key={i}>{t(`paas.after.${i}`, { file: `apps/${name}.yaml` })}</li>)}
          </Box>
        </Card>
      )}
    </Box>
  );
};

const NetworkFlow = ({ d }: { d: Draft }) => {
  const { t } = useI18n();
  return (
    <Flow
      label={t('paas.s.network')}
      lanes={[
        {
          label: t('paas.net.in'),
          nodes: [
            ...(d.web ? [{ title: 'Traefik', sub: `HTTPS → ${d.port}`, tone: 'ok' as const }] : []),
            { title: 'Prometheus', sub: t('paas.net.metrics'), tone: 'ok' as const },
            { title: t('paas.net.others'), sub: t('paas.net.blocked'), dashed: true },
          ],
        },
        { label: t('paas.net.app'), nodes: [{ title: d.name || '…', sub: t('paas.net.own'), tone: 'info' as const }] },
        { label: t('paas.net.out'), nodes: [{ title: t('paas.net.dns'), sub: t('paas.net.always'), tone: 'ok' as const }, { title: t('paas.net.rest'), sub: t('paas.net.rest.d'), dashed: true }] },
      ]}
    />
  );
};

/** The six steps, for a new one and for a change. before and version: the file in the main branch, when it is a change. */
const PaasForm = ({ view, before, version }: { view: PaasView; before?: Form; version?: string }) => {
  const { t } = useI18n();
  const call = usePaasCall();
  const navigate = useNavigate();
  const [d, setD] = useState<Draft>(() => (before ? draftOf(before) : emptyDraft(view.teams.length === 1 ? view.teams[0].name : '')));
  const [at, setAt] = useState(0);
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string>();
  const [sending, setSending] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    // the new step is read out, and the keyboard goes on from it
    if (moved.current) title.current?.focus();
  }, [at]);

  const hosts = view.hosts.join(', ');
  const step = STEPS[at];
  const local = problemsOf(step, d, view.hosts);
  // what the repository has is a warning, in the step that asks for it and before sending: it stops nothing
  const looks = (step === 'where' || step === 'review') && !Object.keys(problemsOf('where', d, view.hosts)).length;
  const found = useRepositoryCheck(looks ? d : undefined);
  const notice = looks && <RepositoryNotice d={d} loading={found.loading} check={found.check} />;
  const err = (field: string): string | undefined => refused[field] ?? (tried && local[field] ? t(`paas.err.${local[field]}`, { hosts }) : undefined);
  const set = (patch: Partial<Draft>, ...fields: string[]) => {
    setD(x => ({ ...x, ...patch }));
    setRefused(r => Object.fromEntries(Object.entries(r).filter(([k]) => !(k in patch) && !fields.includes(k))));
  };
  const go = (i: number) => {
    moved.current = true;
    setTried(false);
    setAt(i);
  };
  const next = () => {
    if (Object.keys(local).length) setTried(true);
    else go(at + 1);
  };
  const send = async () => {
    // a step left with a problem after going back
    const bad = STEPS.findIndex(s => Object.keys(problemsOf(s, d, view.hosts)).length);
    if (bad >= 0) {
      go(bad);
      setTried(true);
      return;
    }
    setSending(true);
    setFailed(undefined);
    try {
      await call(before ? 'PUT' : 'POST', before ? `/app/${before.name}` : '/', before ? { ...formOfDraft(d), version } : formOfDraft(d));
      navigate(`/console/paas/app/${d.name}`);
    } catch (e) {
      const fields = e instanceof PaasError ? e.fields : {};
      setFailed((e as Error).message);
      setRefused(fields);
      const where = stepOf(fields);
      if (where >= 0) go(where);
      setSending(false);
    }
  };

  /** a text field of the draft */
  const text = (k: 'name' | 'title' | 'description' | 'repository' | 'path' | 'service' | 'port' | 'reason' | 'system', field: string = k, more: { help?: string; label?: string; disabled?: boolean; multiline?: boolean } = {}) => (
    <TextField
      size="small" fullWidth required disabled={more.disabled} multiline={more.multiline} label={more.label ?? t(`paas.f.${k}`)} value={d[k]}
      onChange={e => set({ [k]: e.target.value }, field)} error={Boolean(err(field))} helperText={err(field) ?? more.help ?? t(`paas.f.${k}.h`)}
    />
  );
  const select = (k: 'tier' | 'dataClassification' | 'format', label: string, items: string[]) => (
    <TextField select size="small" fullWidth label={t(`paas.f.${label}`)} value={d[k]} onChange={e => set({ [k]: e.target.value })} error={Boolean(err(k))} helperText={err(k) ?? t(`paas.f.${label}.h`)}>
      {[...new Set([...items, d[k]])].map(i => <MenuItem key={i} value={i}>{i}</MenuItem>)}
    </TextField>
  );
  const entity = (k: 'system' | 'owner', items: Named[], extra: string[] = []) => (
    <Autocomplete
      size="small" options={[...new Set([...items.map(i => i.name), ...(d[k] && !d.newSystem ? [d[k]] : []), ...extra])]} value={(k === 'system' && d.newSystem ? '' : d[k]) || null}
      getOptionLabel={v => (v ? titleOf(items, v) : t('paas.f.system.new'))}
      onChange={(_, v) => set(k === 'system' ? { system: v ?? '', newSystem: v === '' } : { [k]: v ?? '' })}
      renderInput={p => <TextField {...p} required label={t(`paas.f.${k}`)} error={Boolean(err(k)) && !(k === 'system' && d.newSystem)} helperText={(k === 'system' && d.newSystem ? undefined : err(k)) ?? t(`paas.f.${k}.h`)} />}
    />
  );
  const size = (s: Size) => view.sizes[s];

  const body: Record<(typeof STEPS)[number], () => ReactNode> = {
    app: () => (
      <>
        <Box sx={TWO}>
          {text('name', 'name', { disabled: Boolean(before) })}
          {text('title')}
        </Box>
        {text('description', 'description', { multiline: true })}
        <Box sx={TWO}>
          <Box sx={{ display: 'grid', gap: 2 }}>
            {entity('system', view.systems, [''])}
            {d.newSystem && text('system', 'system', { label: t('paas.f.system.name'), help: t('paas.f.system.name.h') })}
          </Box>
          {entity('owner', view.teams)}
          {select('tier', 'tier', TIERS)}
          {select('dataClassification', 'class', CLASSIFICATIONS)}
        </Box>
        <Alert severity="info">
          <b>{t('paas.needs')}.</b> {t('paas.needs.t')}
        </Alert>
      </>
    ),
    where: () => (
      <>
        {text('repository', 'repository', { help: t('paas.f.repository.h', { hosts }) })}
        <Box sx={TWO}>
          {text('path', 'path', { help: t('paas.f.path.h', { folders: d.stages.map(s => `${d.path}/${s}`).join(', ') || '—' }) })}
          {select('format', 'format', FORMATS)}
        </Box>
        <Choices
          many name="stages" label={t('paas.f.stages')} value={d.stages} error={err('stages')} help={t('paas.f.stages.h')} onPick={s => set({ stages: toggleStage(d.stages, s as Stage) })}
          items={STAGES.map(s => {
            const kept = Boolean(before?.stages.includes(s));
            return { id: s, title: s, disabled: kept, text: kept ? t('paas.f.stages.locked') : t('paas.f.stages.d', { folder: `${d.path}/${s}` }) };
          })}
        />
        {notice}
        <Choices
          name="size" label={t('paas.f.size')} value={[d.size]} error={err('size')} help={t('paas.f.size.h')} onPick={s => set({ size: s as Size })}
          items={(Object.keys(view.sizes) as Size[]).map(s => ({ id: s, title: s, text: t('paas.f.size.d', { cpu: size(s).cpu, memory: size(s).memoryGi, disk: size(s).diskGi }) }))}
        />
      </>
    ),
    network: () => (
      <>
        <Typography color="text.secondary">{t('paas.d.network')}</Typography>
        <Choices
          name="web" label={t('paas.f.web')} value={[d.web ? 'yes' : 'no']} onPick={v => set({ web: v === 'yes' }, 'web.service', 'web.port')}
          items={['yes', 'no'].map(v => ({ id: v, title: t(`paas.f.web.${v}`), text: t(`paas.f.web.${v}.d`) }))}
        />
        {d.web && (
          <Box sx={TWO}>
            {text('service', 'web.service')}
            {text('port', 'web.port')}
          </Box>
        )}
        <NetworkFlow d={d} />
      </>
    ),
    blocks: () => (
      <>
        <Typography color="text.secondary">{t('paas.d.blocks')}</Typography>
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 1 }}>
          {BLOCKS.map(b => (
            <Box component="li" key={b} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'center', border: 1, borderColor: 'divider', borderRadius: '8px', p: 1.25, color: 'text.secondary' }}>
              {t(`paas.b.${b}`)}
              <Pill>{t('paas.later')}</Pill>
            </Box>
          ))}
        </Box>
      </>
    ),
    data: () => (
      <>
        <Choices
          name="plan" label={t('paas.f.plan')} value={[d.plan]} error={err('plan')} help={t('paas.f.plan.h')} onPick={p => set({ plan: p }, 'reason')}
          items={PLANS.map(p => ({ id: p, title: t(`paas.plan.${p}`), text: t(`paas.plan.${p}.d`) }))}
        />
        {d.plan === 'none' && text('reason')}
      </>
    ),
    review: () => {
      const lines: Array<[number, string, ReactNode]> = [
        [0, 'paas.s.app', <>{d.title} · {titleOf(view.systems, d.system)} · {titleOf(view.teams, d.owner)} · {d.tier} · {d.dataClassification}</>],
        [1, 'paas.f.repository', <><Id>{d.repository}</Id><br /><Id>{d.path}</Id> · {d.format}</>],
        [1, 'paas.f.stages', `${d.stages.join(', ')} · ${d.size} (${sizeText(size(d.size))})`],
        [2, 'paas.s.network', d.web ? <Id>{d.service}:{d.port}</Id> : t('paas.f.web.no.d')],
        [4, 'paas.f.plan', d.plan ? `${t(`paas.plan.${d.plan}`)}${d.plan === 'none' ? `: ${d.reason}` : ''}` : '—'],
      ];
      return (
        <>
          <Typography color="text.secondary">{t('paas.d.review')}</Typography>
          {notice}
          <Facts
            items={lines.map(([i, key, value]) => [
              t(key),
              <Box key={key} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'flex-start' }}>
                <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{value}</Box>
                <Button size="small" onClick={() => go(i)} aria-label={`${t('paas.edit')}: ${t(key)}`} sx={{ textTransform: 'none', flex: 'none' }}>{t('paas.edit')}</Button>
              </Box>,
            ])}
          />
        </>
      );
    },
  };
  const last = at === STEPS.length - 1;
  let action = t(before ? 'paas.askChange' : 'paas.ask');
  if (sending) action = t('paas.sending');
  return (
    <>
      <StepsBar labels={STEPS.map(s => t(`paas.s.${s}`))} at={at} onGo={go} />
      {failed && <Alert severity="error" sx={{ mb: 2 }}>{t('paas.failed', { why: failed })}</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 340px' }, gap: 2, alignItems: 'start' }}>
        <FormCard
          foot={
            <>
              {at > 0 ? <Button variant="outlined" disabled={sending} onClick={() => go(at - 1)}>{t('paas.back')}</Button> : <span />}
              <Button variant="contained" disableElevation disabled={sending} onClick={last ? send : next}>{last ? action : t('paas.next')}</Button>
            </>
          }
        >
          <Typography variant="h5" component="h2" ref={title} tabIndex={-1} sx={{ outline: 'none' }}>
            {t(`paas.s.${step}`)}
          </Typography>
          {body[step]()}
        </FormCard>
        <Side d={d} view={view} changing={Boolean(before)} />
      </Box>
    </>
  );
};

/** Portal › Platform as a Service › New managed namespace, and the change of one (/console/paas/app/:name/change). */
export const PaasFormPage = () => {
  const { t } = useI18n();
  const { name } = useParams();
  const view = usePaas<PaasView>('/');
  const file = usePaas<{ form: Form; may: boolean; url: string; version: string }>(name ? `/app/${name}` : undefined);
  const title = name ? t('paas.change', { name }) : t('nav.paasNew');
  const error = view.error ?? file.error;
  let body: ReactNode = <Progress />;
  if (error) body = <EmptyState tone="neg" title={t(error.status === 404 ? 'paas.missing' : 'paas.error')}>{error.message}</EmptyState>;
  else if (view.data && (!name || file.data)) {
    if (!view.data.available) body = <Alert severity="info">{view.data.reason}</Alert>;
    else if (!view.data.hosts.length) body = <Alert severity="warning">{t('paas.noHost')}</Alert>;
    else if (file.data && !file.data.may) body = <Alert severity="info">{t('paas.notYours', { owner: file.data.form.owner })}</Alert>;
    else if (!name && !view.data.teams.length) body = <Alert severity="info">{t('paas.noTeam')}</Alert>;
    else body = <PaasForm view={view.data} before={file.data?.form} version={file.data?.version} />;
  }
  return (
    <>
      <TitleRow
        crumbs={[[t('nav.portal'), '/console'], [t('nav.paas'), '/console/paas'], ...(name ? [[name, `/console/paas/app/${name}`] as [string, string]] : []), [title]]}
        title={title}
        sub={name ? t('paas.change.sub') : t('paas.new.sub')}
        finding={file.data ? <Link to={file.data.url}>{`apps/${name}.yaml`}</Link> : undefined}
        findingTone="info"
      />
      {body}
    </>
  );
};
