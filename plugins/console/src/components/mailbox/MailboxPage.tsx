import { Link, Progress } from '@backstage/core-components';
import { isMailbox, shown as asText } from '@internal/backstage-plugin-mailbox-common';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { GATEWAYS } from '../../gateways';
import { useI18n } from '../../i18n';
import { kindOf } from '../../interconnection';
import { gatewayAddress, type MailboxesAnswer, type MailboxFiles, mailboxPath, mailboxPulls, type MailboxState, mailboxState, mayChange } from '../../mailbox';
import { type ArchiveRecord as Rec, idParts, recordId } from '../../mailboxEvidence';
import { useClusterGet } from '../../namespace';
import { useRq } from '../../theme/consoleTheme';
import { useZone, type ZoneProgram } from '../../zone';
import { EmptyState, Pill, Section, TitleRow } from '../ui';
import { Activity } from './Activity';
import { Archive } from './Archive';
import { ArchiveRecord } from './ArchiveRecord';
import { RecordPill, useRecordName } from './ArchiveRecords';
import { BasketBar, BasketProvider, BasketReview, useBasket } from './Basket';
import { type Opened, useChangeButtons } from './changeButtons';
import { Changes } from './Changes';
import { Channels } from './Channels';
import { Connect } from './Connect';
import { EditForm } from './EditForm';
import { Overview } from './Overview';
import { IssueNotice, LEVEL_TONE, Notice, ProgrammeIssues, PullNotice, type Tab, useFormat } from './parts';
import { Users } from './Users';

const TABS: Tab[] = ['overview', 'channels', 'users', 'activity', 'archive', 'changes'];
const PAGES = { channels: Channels, users: Users, archive: Archive };
const INTER = '/console/infrastructure/interconnection';

/** GET /api/cluster/infra/mailboxes: the files of every mailbox in git and the open pull requests. */
export const useMailboxes = () => useClusterGet<MailboxesAnswer>('/infra/mailboxes', 60_000);

/** A row of links where one is chosen: the pages, or the programmes. */
const Choice = ({ label, items }: { label: string; items: Array<{ key: string; text: string; to: string; on: boolean; current: 'page' | 'true'; /** a number beside the text, and the name that says what it counts */ n?: number; name?: string }> }) => {
  const rq = useRq();
  return (
    <Box component="nav" aria-label={label} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, minWidth: 0 }}>
      {items.map(i => (
        <Link key={i.key} to={i.to} aria-current={i.on ? i.current : undefined} aria-label={i.name} style={{ padding: '6px 12px', borderRadius: 6, fontWeight: 500, textDecoration: 'none', overflowWrap: 'anywhere', color: i.on ? rq.info.fg : rq.ink, background: i.on ? rq.info.bg : 'transparent', boxShadow: i.on ? `inset 0 -2px 0 ${rq.info.fg}` : 'none' }}>
          {i.text}
          {!!i.n && <Box component="span" sx={{ ml: 0.75, px: 0.75, borderRadius: '10px', bgcolor: rq.warn.bg, color: rq.warn.fg, fontSize: 13 }}>{i.n}</Box>}
        </Link>
      ))}
    </Box>
  );
};

/** What is not known, or is old, said before anything else. */
const News = ({ state, zoneError, gitDown }: { state: MailboxState; zoneError?: string; gitDown?: string }) => {
  const { t } = useI18n();
  const f = useFormat();
  const { news, hostOld } = state;
  const host = (): ReactNode => {
    if (hostOld !== undefined) return <Notice tone="warn" title={t('mbx.n.host', { time: f.date(hostOld) })}>{t('mbx.n.oldWhy')}</Notice>;
    if (news.state === 'none') return zoneError ? null : <Notice title={t('mbx.n.none')}>{t('mbx.n.noneWhy')}</Notice>;
    if (news.state === 'silent') return <Notice tone="warn" title={t('mbx.n.silent')}>{t('mbx.n.noneWhy')}</Notice>;
    if (news.state === 'old') return <Notice tone="warn" title={news.at === undefined ? t('mbx.n.oldNoTime') : t('mbx.n.old', { time: f.date(news.at) })}>{t('mbx.n.oldWhy')}</Notice>;
    return null;
  };
  return (
    <>
      {gitDown !== undefined && <Notice tone="warn" title={t('mbx.n.git')} texts={gitDown ? [gitDown] : []}>{t('mbx.n.gitWhy')}</Notice>}
      {zoneError && <Notice tone="warn" title={t('mbx.n.zone')} texts={[zoneError]} />}
      {host()}
      {state.config.state === 'waiting' && <Notice title={t('mbx.n.waiting')}>{t('mbx.n.waitingWhy')}</Notice>}
      {state.cut && <Notice title={t('mbx.n.cut')}>{t('mbx.n.cutWhy')}</Notice>}
    </>
  );
};

/** "Working", "2 problems"...: the state of the whole mailbox in one pill. */
const StatePill = ({ state }: { state: MailboxState }) => {
  const { t } = useI18n();
  const bad = [...state.issues, ...state.programmes.flatMap(p => p.issues)].filter(i => i.tone === 'neg').length;
  const problems = bad === 1 ? t('mbx.oneProblem') : t('mbx.problems', { n: bad });
  return <Pill tone={LEVEL_TONE[state.level]}>{bad ? problems : t(`mbx.level.${state.level}`)}</Pill>;
};

const BASE: Array<[string, string]> = [['nav.platform', '/console/infrastructure/platform'], ['nav.interconnection', INTER]];
const COLUMN = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2.5 };

type Data = {
  zone: string; program: string; git: ReturnType<typeof useMailboxes>; host: ReturnType<typeof useZone>;
  /** the last files that git gave; undefined: it never answered */
  files?: MailboxFiles; seg?: ZoneProgram; state: MailboxState; now: Date; vmName?: string;
};

/** The pages, inside the basket of the edits. */
const Pages = ({ zone, program, git, host, files, seg, state, now, vmName }: Data) => {
  const { t } = useI18n();
  const { tab: asked = '', record: inPath = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const basket = useBasket();
  const [seen, setSeen] = useState<{ of: string; r: Rec }>();
  const [form, setForm] = useState<Opened & { at: string }>();
  const nameOf = useRecordName();
  const id = `${zone}/${program}`;
  const wanted = params.get('programme') ?? '';
  const onRecord = useCallback((r?: Rec) => setSeen(r && { of: wanted, r }), [wanted]);
  const p = state.programmes.find(x => x.name === wanted) ?? state.programmes[0];
  // without a programme only two pages have something to say
  const tabs = p ? TABS : TABS.filter(x => x === 'overview' || x === 'changes');
  const tab = tabs.find(x => x === asked) ?? 'overview';
  const record = tab === 'archive' ? inPath : '';

  // a form is of the page that it was opened in, and of its programme; the ones of the overview are of the whole mailbox
  const at = tab === 'overview' ? tab : `${tab} ${p?.name}`;
  if (form && form.at !== at) setForm(undefined);
  const opened = form?.at === at ? form : undefined;
  const open = (what: Opened, where = at) => setForm({ ...what, at: where });
  const close = () => setForm(undefined);
  const panel = !!opened || !!basket.reviewing;
  const page = `${tab}/${record}`;
  const was = useRef(page);
  useEffect(() => {
    if (was.current === page) return;
    was.current = page;
    // a form that opens with its page has it already
    const title = panel ? null : document.querySelector('h1');
    title?.setAttribute('tabindex', '-1');
    title?.focus();
  }, [page, panel]);

  const known = !!git.data && git.data.known !== false && !git.error;
  const actions = useChangeButtons(state, known && mayChange(git.data), open);
  const vm = seg?.vms.find(v => v.component === 'sftpgo');
  const name = state.name ?? id;
  const link = (to: Tab, programme?: string, every = false) => {
    const q = new URLSearchParams(params);
    if (programme) q.set('programme', programme);
    if (every) q.set('of', 'all');
    else q.delete('of');
    const search = q.toString();
    return `${mailboxPath(zone, program, to)}${search ? `?${search}` : ''}`;
  };
  // the changes are of the whole mailbox, and are there also when nothing else is
  const changes = tab === 'changes';
  // a file of the zone that cannot be read may give space to anybody
  const empty = !!files && !state.programmes.length && state.zoneFile !== 'unread';
  const whole = tab === 'overview' || !p;
  const Page = tab === 'overview' || tab === 'activity' || tab === 'changes' ? undefined : PAGES[tab];
  // only what happened can be of all the programmes at once
  const all = tab === 'activity' && params.get('of') === 'all';
  const allowed = git.data?.allowed;
  const shown = !!record && !whole;
  const parts = idParts(record);
  const rec = seen && seen.of === wanted && recordId(seen.r) === record ? seen.r : undefined;
  const named = rec ?? parts;
  const recordName = named ? nameOf(named) : t('mbx.r.title');
  const recordCrumbs: Array<[string, string?]> = shown ? [[t('mbx.tab.archive'), link('archive', p.name)], [parts ? nameOf(parts) : recordName]] : [[t(`mbx.tab.${tab}`)]];
  const title = () => {
    if (changes) return t('mbx.tab.changes');
    if (whole) return name;
    return shown ? <Box component="bdi" sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{recordName}</Box> : t(`mbx.tab.${tab}`);
  };
  const pills = () => {
    if (changes) return undefined;
    if (!whole) return rec && <RecordPill r={rec} />;
    return empty ? <Pill tone="warn">{t('mbx.level.empty')}</Pill> : <StatePill state={state} />;
  };
  const about = () => {
    if (changes) return t('mbx.sub.changes');
    if (whole) return t('mbx.about');
    if (shown) return parts && t('mbx.r.of', { id: `${parts.series}/${parts.seq}`, p: p.name });
    return all ? t('mbx.sub.activityAll') : t(`mbx.sub.${tab}`, { p: p.name });
  };
  const chosen = !changes && p && [
    ...(tab === 'activity' ? [{ key: '', text: t('mbx.all'), to: link(tab, p.name, true), on: all, current: 'true' as const }] : []),
    ...state.programmes.map(x => ({ key: x.name, text: x.name, to: link(tab, x.name), on: !all && x.name === p.name, current: 'true' as const })),
  ];
  const waiting = mailboxPulls(git.data?.pulls, zone, program);
  const pulls = waiting.filter(x => whole || x.part === p.name || x.part === 'zone');
  const crumb = `${id}${state.name ? ` · ${state.name}` : ''}`;
  const base = BASE.map(([key, to]): [string, string] => [t(key), to]);
  const changeTab = waiting.length ? { n: waiting.length, name: t('mbx.tab.waiting', { n: waiting.length }) } : {};
  // Changes and the records say it themselves, or have nothing to change
  const cannot = allowed ? 'readOnly' : 'reader';
  const why = known && !mayChange(git.data) && !changes && tab !== 'activity' && !shown ? t(`mbx.why.${cannot}`) : undefined;
  const gitError = git.error ?? (known ? undefined : '');

  const limits = files?.parts.zone?.file && 'limits_mb' in files.parts.zone.file ? Object.keys(files.parts.zone.file.limits_mb ?? {}) : [];
  const done = (programme: string) => {
    const x = state.programmes.find(y => y.name === programme);
    if (!x) return {};
    return { space: limits.includes(programme), gateway: !!x.sources?.length, backup: !!x.archive?.last_collected, file: !!x.kept && x.channels.length > 0 && x.users.length > 0, keycloak: x.collector === 'ok' };
  };
  /** The file of a programme is started in its own page: the links of this one would ask to discard its edits. */
  const start = (programme: string) => {
    const others = [...new Set([...state.programmes.map(x => x.name), ...Object.keys(files?.parts ?? {})])].filter(x => x !== programme && x !== 'zone');
    basket.guard(() => {
      navigate(link('archive', programme));
      open({ kind: 'archive.set', part: programme }, `archive ${programme}`);
    }, others);
  };
  const steps = (inPage: boolean) => (
    <Connect inPage={inPage} zone={zone} program={program} writable={basket.writable} programmes={limits} done={done} gatewayAddress={gatewayAddress(seg)} gatewayTo={`${GATEWAYS}/${zone}-${program}-m2m`} onSpace={programme => open({ kind: 'space.set', part: 'zone', target: programme ? { programme } : undefined })} onStart={start} />
  );
  const change = () => {
    if (!opened) return null;
    const { kind, part, target } = opened;
    if (kind === 'connect') return steps(false);
    return (
      <EditForm
        kind={kind} part={part} target={target}
        parts={basket.partsOf(part)} edits={basket.edits(part)} unread={basket.unread} known={basket.known} busy={!!basket.sending} writable={basket.writable}
        identity={vmName ? { zone, program, name: vmName } : undefined} fingerprints={files?.parts[part]?.fingerprints?.users}
        onAsk={e => { if (basket.ask(part, e)) close(); }} onAdd={e => { if (basket.add(part, e)) close(); }} onCancel={close}
      />
    );
  };
  const content = () => {
    if (changes) return <Changes zone={zone} program={program} answer={git.error ? undefined : git.data} />;
    return (
      <>
        {p && !shown && wanted && wanted !== p.name && <Notice title={t('mbx.otherProgramme', { asked: wanted, p: p.name })} />}
        {/* a record is what its backup server says: the state of the mailbox is not of it */}
        {!shown && (
          <>
            <News state={state} zoneError={host.error} gitDown={gitError} />
            {state.issues.map((i, n) => (
              <IssueNotice key={n} issue={i} name={t('mbx.whole')} />
            ))}
            {whole ? state.programmes.map(x => <ProgrammeIssues key={x.name} p={x} />) : <ProgrammeIssues p={p} />}
            {pulls.map(x => (
              <PullNotice key={x.number} pull={x} />
            ))}
          </>
        )}
        {empty && (
          <Section title={t('mbx.empty')}>
            <Typography color="text.secondary">{t('mbx.emptyWhy')}</Typography>
          </Section>
        )}
        {empty && actions && steps(true)}
        {!empty && whole && <Box><Overview state={state} address={host.data?.domain && `sftp.${zone}.${program}.${host.data.domain}`} image={vm?.disks?.[0]?.image} now={now} actions={actions} /></Box>}
        {!empty && !whole && tab === 'activity' && <Activity zone={zone} program={program} programme={all ? undefined : p.name} allowed={allowed} now={now} />}
        {/* never the record of another programme with the same number */}
        {shown && wanted !== p.name && <Section><EmptyState title={t('mbx.r.noProgramme')} /></Section>}
        {shown && wanted === p.name && <ArchiveRecord id={record} onFound={onRecord} zone={zone} program={program} programme={p.name} allowed={allowed} now={now} />}
        {!empty && !whole && !shown && Page && <Page state={state} p={p} zone={zone} program={program} now={now} actions={actions} server={host.data?.zones?.find(z => z.name === zone)?.programs.find(x => x.name === p.name)?.servers?.backup?.archive} allowed={allowed} />}
      </>
    );
  };
  const head = () => (panel || shown || changes || empty ? undefined : actions?.({ at: 'page', tab, programme: p?.name }));

  return (
    <Box sx={{ ...COLUMN, maxWidth: 1240 }}>
      <TitleRow crumbs={whole && !changes ? [...base, [crumb]] : [...base, [crumb, link('overview', p?.name)], ...recordCrumbs]} title={title()} pills={pills()} sub={about()} actions={head()} />
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, justifyContent: 'space-between', alignItems: 'center' }}>
        <Choice label={t('mbx.nav')} items={tabs.map(x => ({ key: x, text: t(`mbx.tab.${x}`), to: link(x, p?.name), on: x === tab, current: 'page' as const, ...(x === 'changes' ? changeTab : {}) }))} />
        {chosen && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" aria-hidden>
              {t('mbx.programme')}
            </Typography>
            <Choice label={t('mbx.programme')} items={chosen} />
          </Box>
        )}
      </Box>
      {why && <Typography variant="body2" color="text.secondary">{why}</Typography>}
      <BasketBar />
      {basket.reviewing && <BasketReview />}
      {/* the form and the page stay under what is over them: what was typed is kept, and nothing is read again */}
      {opened && <Box sx={{ display: basket.reviewing ? 'none' : 'block', minWidth: 0 }}>{change()}</Box>}
      <Box sx={panel ? { display: 'none' } : COLUMN}>{content()}</Box>
    </Box>
  );
};

const Frame = ({ id, children }: { id: string; children: ReactNode }) => {
  const { t } = useI18n();
  return (
    <Box sx={{ display: 'grid', gap: 2.5, maxWidth: 1240 }}>
      <TitleRow crumbs={[...BASE.map(([key, to]): [string, string] => [t(key), to]), [id]]} title={id} />
      {children}
    </Box>
  );
};

const Absent = ({ id }: { id: string }) => {
  const { t } = useI18n();
  return (
    <Frame id={id}>
      <Section>
        <EmptyState title={t('mbx.absent', { id })} action={<Link to={INTER}>{t('mbx.toInterconnection')}</Link>}>{t('mbx.absentWhy')}</EmptyState>
      </Section>
    </Frame>
  );
};

/**
 * Platform › Interconnection › Administer: the pages of an SFTP mailbox (design 2026-12-31), from the files of git and
 * the last report of its VM. Everybody of the platform reads them; the changes, each one a pull request, are only for who
 * may ask for one. The edits that are not sent, and a form that is open, stay while git is read again or does not answer.
 */
const Mailbox = ({ zone, program }: { zone: string; program: string }) => {
  const git = useMailboxes();
  const host = useZone();
  // git fails for a moment: what it said before is still the best that is known
  const last = useRef<MailboxesAnswer>();
  if (git.data && git.data.known !== false) last.current = git.data;
  const answer = last.current;
  const id = `${zone}/${program}`;
  if ((git.loading && !git.data) || (host.loading && !host.data)) return <Frame id={id}><Progress /></Frame>;

  const now = new Date();
  const mine = (m: { zone: string; program: string }) => m.zone === zone && m.program === program;
  const found = answer?.mailboxes?.find(mine);
  // read, and nothing there: git has no file of it
  const files = found ?? (answer ? { dir: `${zone}-${program}`, zone, program, parts: {} } : undefined);
  const view = host.data?.mailboxes?.find(mine);
  const seg = host.data?.zones?.find(z => z.name === zone)?.programs.find(x => x.name === program);
  if (!found && !view && answer && host.data && (!seg || kindOf(seg.name, seg.kind) !== 'landing')) {
    return <Absent id={id} />;
  }
  const known = !!git.data && git.data.known !== false && !git.error;
  const state = mailboxState(files, view, now, host.data?.generated, known);
  // as the files name it: the zone gives the name of the machine, vm-<zone>-<segregation>-<name>
  const machine = seg?.vms.find(v => v.component === 'sftpgo')?.name;
  const prefix = `vm-${zone}-${program}-`;
  const vmName = state.name ?? (machine?.startsWith(prefix) ? machine.slice(prefix.length) : machine);
  return (
    <BasketProvider
      zone={zone} program={program} path={mailboxPath(zone, program)}
      parts={known ? files?.parts : undefined} pulls={mailboxPulls(git.data?.pulls, zone, program)} pullsKnown={git.data?.pullsKnown}
      // also while git does not answer: what is not sent is kept, and nothing goes out
      writable={!!git.data?.allowed && !!git.data.writable}
      identity={vmName ? { zone, program, name: vmName } : undefined} reload={git.reload}
    >
      <Pages key={id} zone={zone} program={program} git={git} host={host} files={files} seg={seg} state={state} now={now} vmName={vmName} />
    </BasketProvider>
  );
};

/** Only an address that can be of a mailbox is drawn or asked for: its zone goes into commands that a person copies, also while nothing answers. */
export const MailboxPage = () => {
  const { zone = '', program = '' } = useParams();
  return isMailbox(zone, program) ? <Mailbox zone={zone} program={program} /> : <Absent id={asText(`${zone}/${program}`)} />;
};
