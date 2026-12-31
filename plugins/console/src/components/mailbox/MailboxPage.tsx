import { Link, Progress } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { type ReactNode, useCallback, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { kindOf } from '../../interconnection';
import { type MailboxesAnswer, mailboxPath, mailboxPulls, type MailboxState, mailboxState, mayChange } from '../../mailbox';
import { type ArchiveRecord as Rec, idParts, recordId } from '../../mailboxEvidence';
import { useClusterGet } from '../../namespace';
import { useRq } from '../../theme/consoleTheme';
import { useZone } from '../../zone';
import { EmptyState, Pill, Section, TitleRow } from '../ui';
import { Activity } from './Activity';
import { Archive } from './Archive';
import { ArchiveRecord } from './ArchiveRecord';
import { RecordPill, useRecordName } from './ArchiveRecords';
import { Channels } from './Channels';
import { Overview } from './Overview';
import { type Actions, IssueNotice, LEVEL_TONE, Notice, ProgrammeIssues, PullNotice, type Tab, useFormat } from './parts';
import { Users } from './Users';

export type { Actions, Place } from './parts';

const TABS: Tab[] = ['overview', 'channels', 'users', 'activity', 'archive'];
const PAGES = { channels: Channels, users: Users, archive: Archive };
const INTER = '/console/infrastructure/interconnection';

/** GET /api/cluster/infra/mailboxes: the files of every mailbox in git and the open pull requests. */
export const useMailboxes = () => useClusterGet<MailboxesAnswer>('/infra/mailboxes', 60_000);

/** A row of links where one is chosen: the pages, or the programmes. */
const Choice = ({ label, items }: { label: string; items: Array<{ key: string; text: string; to: string; on: boolean; current: 'page' | 'true' }> }) => {
  const rq = useRq();
  return (
    <Box component="nav" aria-label={label} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, minWidth: 0 }}>
      {items.map(i => (
        <Link key={i.key} to={i.to} aria-current={i.on ? i.current : undefined} style={{ padding: '6px 12px', borderRadius: 6, fontWeight: 500, textDecoration: 'none', overflowWrap: 'anywhere', color: i.on ? rq.info.fg : rq.ink, background: i.on ? rq.info.bg : 'transparent', boxShadow: i.on ? `inset 0 -2px 0 ${rq.info.fg}` : 'none' }}>
          {i.text}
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

/**
 * Platform › Interconnection › Administer: the pages of an SFTP mailbox (design 2026-12-31), from the files of git and
 * the last report of its VM. Everybody of the platform reads them; actions fills the places of the changes, only for
 * who may ask for one.
 */
export const MailboxPage = ({ actions: given }: { actions?: Actions }) => {
  const { t } = useI18n();
  const { zone = '', program = '', tab: asked = '', record: inPath = '' } = useParams();
  const [params] = useSearchParams();
  const [seen, setSeen] = useState<{ of: string; r: Rec }>();
  const nameOf = useRecordName();
  const git = useMailboxes();
  const host = useZone();
  const id = `${zone}/${program}`;
  const tab = TABS.find(x => x === asked) ?? 'overview';
  const record = tab === 'archive' ? inPath : '';
  const asks = params.get('programme') ?? '';
  const onRecord = useCallback((r?: Rec) => setSeen(r && { of: asks, r }), [asks]);
  const base: Array<[string, string?]> = [[t('nav.platform'), '/console/infrastructure/platform'], [t('nav.interconnection'), INTER]];
  if ((git.loading && !git.data) || (host.loading && !host.data)) {
    return (
      <Box sx={{ display: 'grid', gap: 2.5, maxWidth: 1240 }}>
        <TitleRow crumbs={[...base, [id]]} title={id} />
        <Progress />
      </Box>
    );
  }

  const now = new Date();
  const actions = mayChange(git.data) ? given : undefined;
  const mine = (m: { zone: string; program: string }) => m.zone === zone && m.program === program;
  const found = git.data?.mailboxes?.find(mine);
  const inGit = !!git.data && git.data.known !== false;
  // read, and nothing there: git has no file of it
  const files = found ?? (inGit ? { dir: `${zone}-${program}`, zone, program, parts: {} } : undefined);
  const view = host.data?.mailboxes?.find(mine);
  const state = mailboxState(files, view, now, host.data?.generated);
  const gitError = git.error ?? (inGit ? undefined : '');

  const seg = host.data?.zones?.find(z => z.name === zone)?.programs.find(p => p.name === program);
  if (!found && !view && inGit && host.data && (!seg || kindOf(seg.name, seg.kind) !== 'landing')) {
    return (
      <Box sx={{ display: 'grid', gap: 2.5, maxWidth: 1240 }}>
        <TitleRow crumbs={[...base, [id]]} title={id} />
        <Section>
          <EmptyState title={t('mbx.absent', { id })} action={<Link to={INTER}>{t('mbx.toInterconnection')}</Link>}>{t('mbx.absentWhy')}</EmptyState>
        </Section>
      </Box>
    );
  }

  const serverOf = (programme: string) => host.data?.zones?.find(z => z.name === zone)?.programs.find(x => x.name === programme)?.servers?.backup?.archive;
  const vm = seg?.vms.find(v => v.component === 'sftpgo');
  const name = state.name ?? id;
  const wanted = asks;
  const p = state.programmes.find(x => x.name === wanted) ?? state.programmes[0];
  const link = (to: Tab, programme?: string, every = false) => {
    const q = new URLSearchParams(params);
    if (programme) q.set('programme', programme);
    if (every) q.set('of', 'all');
    else q.delete('of');
    const search = q.toString();
    return `${mailboxPath(zone, program, to)}${search ? `?${search}` : ''}`;
  };
  // a file of the zone that cannot be read may give space to anybody
  const empty = inGit && !state.programmes.length && state.zoneFile !== 'unread';
  const whole = tab === 'overview' || !p;
  const Page = tab === 'overview' || tab === 'activity' ? undefined : PAGES[tab];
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
    if (whole) return name;
    return shown ? <Box component="bdi" sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{recordName}</Box> : t(`mbx.tab.${tab}`);
  };
  const pills = () => {
    if (!whole) return rec && <RecordPill r={rec} />;
    return empty ? <Pill tone="warn">{t('mbx.level.empty')}</Pill> : <StatePill state={state} />;
  };
  const about = () => {
    if (whole) return t('mbx.about');
    if (shown) return parts && t('mbx.r.of', { id: `${parts.series}/${parts.seq}`, p: p.name });
    return all ? t('mbx.sub.activityAll') : t(`mbx.sub.${tab}`, { p: p.name });
  };
  const chosen = p && [
    ...(tab === 'activity' ? [{ key: '', text: t('mbx.all'), to: link(tab, p.name, true), on: all, current: 'true' as const }] : []),
    ...state.programmes.map(x => ({ key: x.name, text: x.name, to: link(tab, x.name), on: !all && x.name === p.name, current: 'true' as const })),
  ];
  const pulls = mailboxPulls(git.data?.pulls, zone, program).filter(x => whole || x.part === p.name || x.part === 'zone');
  const crumb = `${id}${state.name ? ` · ${state.name}` : ''}`;

  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2.5, maxWidth: 1240 }}>
      <TitleRow
        crumbs={whole ? [...base, [crumb]] : [...base, [crumb, link('overview', p.name)], ...recordCrumbs]}
        title={title()}
        pills={pills()}
        sub={about()}
        actions={shown ? undefined : actions?.({ at: 'page', tab, programme: p?.name })}
      />
      {p && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, justifyContent: 'space-between', alignItems: 'center' }}>
          <Choice label={t('mbx.nav')} items={TABS.map(x => ({ key: x, text: t(`mbx.tab.${x}`), to: link(x, p.name), on: x === tab, current: 'page' as const }))} />
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" aria-hidden>
              {t('mbx.programme')}
            </Typography>
            <Choice label={t('mbx.programme')} items={chosen!} />
          </Box>
        </Box>
      )}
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
      {!empty && whole && <Box><Overview state={state} address={host.data?.domain && `sftp.${zone}.${program}.${host.data.domain}`} image={vm?.disks?.[0]?.image} now={now} actions={actions} /></Box>}
      {!empty && !whole && tab === 'activity' && <Activity zone={zone} program={program} programme={all ? undefined : p.name} allowed={allowed} now={now} />}
      {/* never the record of another programme with the same number */}
      {shown && wanted !== p.name && <Section><EmptyState title={t('mbx.r.noProgramme')} /></Section>}
      {shown && wanted === p.name && <ArchiveRecord id={record} onFound={onRecord} zone={zone} program={program} programme={p.name} allowed={allowed} now={now} />}
      {!empty && !whole && !shown && Page && <Page state={state} p={p} zone={zone} program={program} now={now} actions={actions} server={serverOf(p.name)} allowed={allowed} />}
    </Box>
  );
};
