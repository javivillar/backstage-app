import { Link, Progress } from '@backstage/core-components';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { type Form, type ImageRepository, type ImageState, type ImageVersion, type ProjectImages, type RequestState, type Stage, type StageState, usePaas } from '../../paas';
import { useRq } from '../../theme/consoleTheme';
import { bytes } from '../ClusterOverviewPage';
import { Card } from '../NamespaceSections';
import { Table } from '../NetworkPage';
import { EmptyState, Facts, Id, Kpis, Pill, Row, TitleRow, type Tone } from '../ui';
import { canUse, changeOf, isVersion, linesOf, nameOf, partsOf, shown, stagesOf } from './imagesModel';
import { Choices } from './parts';

const TONE: Record<ImageState, Tone> = { ready: 'pos', excepted: 'warn', checking: 'info', unsigned: 'info', critical: 'neg', failed: 'neg' };
const SEVERITY = { ready: 'success', excepted: 'warning', checking: 'info', unsigned: 'info', critical: 'error', failed: 'error' } as const;
const StateOf = ({ v }: { v: ImageVersion }) => {
  const { t } = useI18n();
  return <Pill tone={TONE[v.state]}>{t(`paas.i.s.${v.state}`)}</Pill>;
};

/** A button that copies a text and says whether it could: without https a browser has no clipboard. */
const Copy = ({ text, label, main }: { text: string; label: string; main?: boolean }) => {
  const { t } = useI18n();
  const [done, setDone] = useState<{ text: string; ok: boolean }>();
  const result = done?.text === text ? done : undefined;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone({ text, ok: true });
    } catch {
      setDone({ text, ok: false });
    }
  };
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
      <Button size="small" variant={main ? 'contained' : 'outlined'} disableElevation onClick={copy}>{label}</Button>
      <Typography component="span" variant="caption" role="status" color={result?.ok === false ? 'error' : 'text.secondary'}>
        {result && t(result.ok ? 'prt.copied' : 'paas.i.copy.failed')}
      </Typography>
    </Box>
  );
};
const Lines = ({ text, label }: { text: string; label: string }) => {
  const rq = useRq();
  return (
    <>
      <Box component="pre" sx={{ m: 0, p: 1.5, bgcolor: rq.raised, border: `1px solid ${rq.border}`, borderRadius: '8px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><Id>{text}</Id></Box>
      <Copy text={text} label={label} main />
    </>
  );
};

type Pick = { repo: string; digest: string; stage: Stage };

/** What each stage runs, from Kubernetes: it is known also when Harbor does not answer. */
const RunsNow = ({ stages, repositories, prefix, onPick }: { stages: StageState[]; repositories: ImageRepository[]; prefix: string; onPick: (p: Pick) => void }) => {
  const { t } = useI18n();
  const names = [...new Set(stages.flatMap(s => s.images ?? []).map(i => partsOf(i).repository))].sort();
  const short = (repository: string) => (repository.startsWith(prefix) ? repository.slice(prefix.length) : repository);
  if (!names.length) return <EmptyState title={t(stages.some(s => !s.images && s.exists !== false) ? 'paas.notRead' : 'paas.st.none')} />;
  return (
    <Table
      head={[t('paas.i.image'), ...stages.map(s => s.stage), ' ']}
      rows={names.map(repository => {
        const versions = repositories.find(r => prefix + r.name === repository)?.versions ?? [];
        const cells = stages.map(s => {
          if (!s.images) return s.exists === false ? '—' : t('paas.notRead');
          const mine = s.images.filter(i => partsOf(i).repository === repository);
          if (!mine.length) return '—';
          return (
            <Box key={s.stage} sx={{ display: 'grid', gap: 0.5 }}>
              {mine.map(i => {
                const v = versions.find(x => isVersion(i, repository, x));
                const { tag, digest } = partsOf(i);
                return (
                  <span key={i}>
                    {v ? nameOf(v) : tag ?? ''} {digest && <Typography component="div" variant="caption" color="text.secondary" title={digest}><Id>{`${digest.slice(0, 19)}…`}</Id></Typography>}
                  </span>
                );
              })}
            </Box>
          );
        });
        // the newest usable version that the stage before pro runs, and pro does not
        const pro = stages.find(s => s.stage === 'pro');
        const before = stages.filter(s => s.stage !== 'pro').pop();
        const next = pro?.images && before && versions.find(v => canUse(v) && stagesOf([before], repository, v).length && !stagesOf([pro], repository, v).length);
        return [
          <b key="n">{short(repository)}</b>,
          ...cells,
          next ? <Button key="b" size="small" onClick={() => onPick({ repo: short(repository), digest: next.digest, stage: 'pro' })}>{t('paas.i.promote', { v: nameOf(next) })}</Button> : '',
        ];
      })}
    />
  );
};

/** The version chosen: what it is, and the lines to put it in a stage. */
const Chosen = ({ v, repo, versions, stages, repository, stage, onStage, form, url }: {
  v: ImageVersion; repo: string; versions: ImageVersion[]; stages: StageState[]; repository: string; stage?: Stage; onStage: (s: Stage) => void; form?: Form; url?: string;
}) => {
  const { t, lang } = useI18n();
  const change = stage && changeOf(stages, stage, repository, versions, v);
  const lines = form && stage && linesOf(form.format, form.path, stage, repository, v.digest);
  return (
    <Card title={`${repo} ${nameOf(v)}`}>
      <span><StateOf v={v} /></span>
      {v.state !== 'ready' && <Alert severity={SEVERITY[v.state]}>{t(`paas.i.d.${v.state}`)}</Alert>}
      <Facts
        labelWidth={90}
        items={[
          ['Digest', <Id key="d">{v.digest}</Id>],
          [t('paas.i.pushed'), v.pushed ? new Date(v.pushed).toLocaleString(lang) : '—'],
          ['SBOM', t(v.sbom ? 'paas.i.sbom.yes' : 'paas.i.sbom.no')],
        ]}
      />
      {canUse(v) && <Copy text={v.digest} label={t('paas.i.copy.digest')} />}
      {canUse(v) && stage && change && (
        <>
          <Choices label={t('paas.i.use')} name="stage" value={[stage]} onPick={s => onStage(s as Stage)} items={stages.map(s => ({ id: s.stage, title: s.stage }))} />
          <Alert severity={change.kind === 'back' || change.kind === 'untried' ? 'warning' : 'info'}>{t(`paas.i.c.${change.kind}`, { stage, from: change.from ?? '', to: nameOf(v) })}</Alert>
          {lines && form ? (
            <>
              <Box><b>{lines.file}</b><Typography variant="caption" color="text.secondary" component="div">{t(`paas.i.f.${form.format}`)}</Typography></Box>
              <Lines text={lines.text} label={t('paas.i.copy.lines')} />
              <Typography variant="caption" color="text.secondary">{t('paas.i.commit')}</Typography>
              <Link to={form.repository}>{t('paas.i.repository')}</Link>
            </>
          ) : (
            <Typography color="text.secondary">{t('paas.i.nofile')}</Typography>
          )}
        </>
      )}
      {url && <Link to={url}>{t('paas.i.harbor')}</Link>}
    </Card>
  );
};

type CatalogImage = { repository: string; name: string; project: string; tags: Array<{ tag: string; pull: string; summary: string; audience: string; state: string; inHarbor: boolean }> };
/** The images of the platform that an application may use, and the two ways to use one. */
const OfThePlatform = ({ prefix }: { prefix: string }) => {
  const { t } = useI18n();
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [images, setImages] = useState<CatalogImage[] | 'error'>();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string>();
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch(`${await discovery.getBaseUrl('sbom')}/images`);
      if (!res.ok) throw new Error(String(res.status));
      return ((await res.json()) as { images?: CatalogImage[] }).images ?? [];
    })().then(x => alive && setImages(x), () => alive && setImages('error'));
    return () => {
      alive = false;
    };
  }, [discovery, fetch]);
  if (!images) return <Progress />;
  if (images === 'error') return <EmptyState tone="neg" title={t('paas.error')} />;
  const tags = images.flatMap(i => i.tags.filter(x => x.inHarbor && x.audience !== 'platform' && !['deprecated', 'retired'].includes(x.state)).map(x => ({ ...x, id: `${i.name}:${x.tag}` })));
  const found = tags.filter(x => `${x.pull} ${x.summary}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 12);
  const one = found.find(x => x.pull === picked) ?? found[0];
  const copy = one && `${prefix}${one.id}`;
  return (
    <Row spans={[8, 5]}>
      <Card title={t('paas.i.platform')} sub={t('paas.i.platform.sub')}>
        <TextField size="small" label={t('paas.i.search.image')} value={q} onChange={e => setQ(e.target.value)} />
        {found.length ? <Choices label={t('paas.i.found', { n: found.length, m: tags.length })} name="platform" value={[one.pull]} onPick={setPicked} items={found.map(x => ({ id: x.pull, title: x.id, text: x.summary }))} /> : <EmptyState title={t('paas.i.none')} />}
        <Link to="/console/images">{t('paas.i.catalogue')}</Link>
      </Card>
      {one ? (
        <Card title={one.id}>
          <b>{t('paas.i.base')}</b>
          <Typography color="text.secondary">{t('paas.i.base.d')}</Typography>
          <Lines text={`FROM ${one.pull}`} label={t('paas.i.copy.line')} />
          <b>{t('paas.i.asis')}</b>
          <Typography color="text.secondary">{t('paas.i.asis.d')}</Typography>
          <Lines text={`docker pull ${one.pull}\ndocker tag ${one.pull} ${copy}\ndocker push ${copy}`} label={t('paas.i.copy.commands')} />
        </Card>
      ) : <span />}
    </Row>
  );
};

/** Portal › Platform as a Service › an application › Images: choose a version and copy it to the manifests. */
export const PaasImagesPage = () => {
  const { t, lang } = useI18n();
  const { name = '' } = useParams();
  const state = usePaas<RequestState>(`/app/${name}/state`);
  const file = usePaas<{ form: Form }>(`/app/${name}`);
  const project = usePaas<ProjectImages>(`/app/${name}/images`);
  const [tab, setTab] = useState<'yours' | 'platform'>('yours');
  const [pick, setPick] = useState<Partial<Pick>>({});
  const [q, setQ] = useState('');
  const crumbs: Array<[string, string?]> = [[t('nav.portal'), '/console'], [t('nav.paas'), '/console/paas'], [name, `/console/paas/app/${name}`], [t('paas.i.title')]];
  const reload = () => [state, file, project].forEach(x => x.reload());
  const refresh = <Button variant="outlined" disabled={state.loading || project.loading} onClick={reload}>{t('paas.r.refresh')}</Button>;
  if (state.error) {
    return (
      <>
        <TitleRow crumbs={crumbs} title={t('paas.i.title')} actions={refresh} />
        <EmptyState tone="neg" title={t(state.error.status === 404 ? 'paas.missing' : 'paas.error')}>{state.error.message}</EmptyState>
      </>
    );
  }
  if (!state.data) return <Progress />;
  const stages = state.data.app?.stages ?? [];
  const prefix = `${state.data.harbor || '<Harbor>'}/app-${name}/`;
  const repositories = (project.data?.repositories ?? []).map(r => ({ ...r, versions: shown(r, prefix + r.name, stages) }));
  const every = repositories.flatMap(r => r.versions.map(v => ({ v, at: stagesOf(stages, prefix + r.name, v) })));
  const repo = repositories.find(r => r.name === pick.repo) ?? repositories[0];
  const v = repo && (repo.versions.find(x => x.digest === pick.digest) ?? repo.versions.find(canUse) ?? repo.versions[0]);
  const stage = stages.find(s => s.stage === pick.stage)?.stage ?? stages[0]?.stage;
  const inState = (...s: ImageState[]) => every.filter(x => s.includes(x.v.state));
  const bad = inState('critical', 'failed');
  const wanted = q.trim().toLowerCase();
  const rows = (repo?.versions ?? []).filter(x => `${x.tags.join(' ')} ${x.digest}`.toLowerCase().includes(wanted));
  const failure = project.error?.message ?? (project.data && !project.data.available ? project.data.reason : undefined);
  const push = `docker login ${prefix.split('/')[0]}\ndocker build --platform linux/amd64 -t ${prefix}web:1.0.0 .\ndocker push ${prefix}web:1.0.0`;

  return (
    <>
      <TitleRow
        crumbs={crumbs}
        title={t('paas.i.of', { name: state.data.title })}
        sub={t('paas.i.sub')}
        actions={<>{refresh}{project.data?.url && <Button href={project.data.url} target="_blank" rel="noopener noreferrer" variant="outlined">{t('paas.i.harbor')}</Button>}</>}
      />
      {state.data.warnings.length > 0 && <Alert severity="warning" sx={{ mb: 2 }}>{t('paas.warnings', { what: state.data.warnings.join(', ') })}</Alert>}
      {every.length > 0 && (
        <Kpis
          items={[
            { label: t('paas.i.k.images'), value: repositories.length },
            { label: t('paas.i.k.ready'), value: t('paas.of', { n: inState('ready', 'excepted').length, m: every.length }) },
            { label: t('paas.i.k.now'), value: inState('checking', 'unsigned').length, note: t('paas.i.k.now.d') },
            { label: t('paas.i.k.bad'), value: bad.length, note: bad.length ? t('paas.i.k.bad.d', { n: bad.filter(x => x.at.length).length }) : undefined, tone: bad.length ? 'bad' : undefined },
          ]}
        />
      )}
      <Tabs value={tab} onChange={(_, x) => setTab(x)} sx={{ mb: 2 }}>
        <Tab value="yours" label={t('paas.i.yours')} />
        <Tab value="platform" label={t('paas.i.platform')} />
      </Tabs>
      {tab === 'platform' && <OfThePlatform prefix={prefix} />}
      {tab === 'yours' && (
        <Box sx={{ display: 'grid', gap: 3 }}>
          {stages.length > 0 && (
            <Card title={t('paas.i.runs')} sub={t('paas.i.runs.sub')}>
              <RunsNow stages={stages} repositories={repositories} prefix={prefix} onPick={p => { setPick(p); setQ(''); }} />
            </Card>
          )}
          {project.loading && !project.data && <Progress />}
          {failure && <EmptyState tone="neg" title={t('paas.i.down')}>{failure}</EmptyState>}
          {project.data?.available && !every.length && (
            <Card title={t('paas.i.empty')}>
              <Typography color="text.secondary">{t('paas.i.empty.d')}</Typography>
              <Lines text={push} label={t('paas.i.copy.commands')} />
              <Typography variant="caption" color="text.secondary">{t('paas.i.empty.user')}</Typography>
            </Card>
          )}
          {!failure && every.length > 0 && repo && (
            <Row spans={[8, 5]}>
              <Card title={t('paas.i.inHarbor')} sub={<Id>{`app-${name}`}</Id>}>
                <Choices
                  label={t('paas.i.image')} name="repository" value={[repo.name]} onPick={r => { setPick({ repo: r, stage: pick.stage }); setQ(''); }}
                  items={repositories.map(r => ({ id: r.name, title: r.name, text: t('paas.i.count', { n: r.versions.filter(canUse).length, m: r.versions.length }) }))}
                />
                <TextField size="small" label={t('paas.i.search')} value={q} onChange={e => setQ(e.target.value)} />
                {rows.length ? (
                  <Table
                    head={[t('paas.i.version'), t('paas.col.state'), t('paas.i.vulnerabilities'), t('paas.i.size'), t('paas.i.runsIn'), ' ']}
                    rows={rows.map(x => [
                      <Box key="v" sx={{ display: 'grid' }}><b>{nameOf(x)}</b><Typography variant="caption" color="text.secondary">{x.pushed ? new Date(x.pushed).toLocaleString(lang) : ''}</Typography></Box>,
                      <StateOf key="s" v={x} />,
                      x.critical === undefined ? '—' : `${x.critical} · ${x.high} · ${x.medium}`,
                      x.size ? bytes(x.size) : '—',
                      stagesOf(stages, prefix + repo.name, x).join(', ') || '—',
                      <Button key="b" size="small" variant={x === v ? 'contained' : 'outlined'} disableElevation aria-pressed={x === v} aria-label={`${t(canUse(x) ? 'paas.i.choose' : 'paas.i.why')}: ${nameOf(x)}`} onClick={() => setPick({ repo: repo.name, digest: x.digest, stage })}>
                        {t(canUse(x) ? 'paas.i.choose' : 'paas.i.why')}
                      </Button>,
                    ])}
                  />
                ) : <EmptyState title={t('paas.i.none')} />}
                {repo.more && <Typography variant="caption" color="text.secondary">{t('paas.i.more')}</Typography>}
              </Card>
              {v ? <Chosen v={v} repo={repo.name} versions={repo.versions} stages={stages} repository={prefix + repo.name} stage={stage} onStage={s => setPick({ repo: repo.name, digest: v.digest, stage: s })} form={file.data?.form} url={project.data?.url} /> : <span />}
            </Row>
          )}
        </Box>
      )}
    </>
  );
};
