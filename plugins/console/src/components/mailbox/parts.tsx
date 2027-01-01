import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { type ReactNode } from 'react';
import { type Lang, useI18n } from '../../i18n';
import type { Problem } from '@internal/backstage-plugin-mailbox-common';
import type { ArchiveReport, Issue, MailboxState, ProgrammeState } from '../../mailbox';
import type { ServerArchive } from '../../mailboxEvidence';
import { MONO, useRq } from '../../theme/consoleTheme';
import type { ConsolePull } from '../../zone';
import { choose, Pill, Section, EmptyState, type Tone } from '../ui';

export type Tab = 'overview' | 'channels' | 'users' | 'activity' | 'archive' | 'changes';
/** Where a page leaves room for a change: the head of a page, the space, a channel, its members (a new one), one of them (its name too), a user. */
export type Place =
  | { at: 'page'; tab: Tab; programme?: string }
  | { at: 'space' }
  | { at: 'channel'; programme: string; channel: string }
  | { at: 'members'; programme: string; channel: string }
  | { at: 'member'; programme: string; channel: string; user: string; side: 'send' | 'take' }
  | { at: 'user'; programme: string; user: string };
/** What a person who may ask for changes gets in each place; without it the pages only read. */
export type Actions = (place: Place) => ReactNode;
/** What every page of a programme gets. */
export type ProgrammeProps = { state: MailboxState; p: ProgrammeState; zone: string; program: string; now: Date; actions?: Actions; /** what the backup server says of its archive */ server?: ServerArchive; /** whether this person may see names; undefined: not known */ allowed?: boolean };

/** A date and time in the language of the console. */
export const dateText = (at: number, lang: Lang) => new Date(at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' });
/** "3 minutes ago" within the hour, else the date. */
export function agoText(at: number, now: Date, lang: Lang): string {
  const min = Math.round((now.getTime() - at) / 60_000);
  return min >= 0 && min < 60 ? new Intl.RelativeTimeFormat(lang, { numeric: 'always' }).format(-Math.max(min, 1), 'minute') : dateText(at, lang);
}
export const count = (n: number, lang: Lang) => n.toLocaleString(lang);
/** MB as the files write them: 800 MB, 10 GB, 6.7 GB. */
export const sizeText = (mb: number, lang: Lang) =>
  Math.abs(mb) < 1000 ? `${count(Math.round(mb), lang)} MB` : `${(mb / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })} GB`;

/** The formats of the console's language, and a value or "Not known". */
export function useFormat() {
  const { t, lang } = useI18n();
  return {
    size: (mb: number) => sizeText(mb, lang),
    count: (n: number) => count(n, lang),
    date: (at: number) => dateText(at, lang),
    ago: (at: number, now: Date) => agoText(at, now, lang),
    /** A text with a number: the key with a 1 at its end is the singular. */
    many: (key: string, n: number) => t(n === 1 ? `${key}1` : key, { n: count(n, lang) }),
    known: <T,>(x: T | undefined | null, text: (x: T) => string) => (x === undefined || x === null ? t('mbx.unknown') : text(x)),
  };
}

export const LEVEL_TONE: Record<ProgrammeState['level'], Tone> = { ok: 'pos', warn: 'warn', bad: 'neg', unknown: 'neu' };

/** Something to know before reading the page: its title, why, and what the machine said, as plain text. */
export const Notice = ({ tone = 'info', title, children, texts = [] }: { tone?: 'neg' | 'warn' | 'info'; title: ReactNode; children?: ReactNode; texts?: string[] }) => {
  const rq = useRq();
  return (
    <Box data-tone={tone} sx={{ bgcolor: rq[tone].bg, color: rq[tone].fg, borderRadius: '8px', px: 2, py: 1.25, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.5, overflowWrap: 'anywhere' }}>
      <Box component="b" sx={{ fontWeight: 600 }}>
        {title}
      </Box>
      {children}
      {texts.length > 0 && (
        <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
          {texts.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </Box>
      )}
    </Box>
  );
};

/** What the rules say of a file: the texts of the forms (mbf.p.*); without one, the place in the file and the name of the rule. */
function useProblemText() {
  const { t, has } = useI18n();
  const f = useFormat();
  const sizes = ['total', 'limit', 'least'];
  return ({ key, vars = {} }: Problem) => {
    const where = vars.where ? `${vars.where}: ` : '';
    if (!has(`mbf.p.${key}`)) return where + key;
    const mb = /^(limits|quota|outbox)\./.test(key);
    return where + t(`mbf.p.${key}`, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, mb && sizes.includes(k) && typeof v === 'number' ? f.size(v) : v])));
  };
}

const LOOK = 'jssh backup\nsudo refresquito-backup mailbox status';

/** What is wrong with a programme, or with the whole mailbox. */
export const IssueNotice = ({ issue, name, archive, outbox }: { issue: Issue; name: string; archive?: ArchiveReport; outbox?: number }) => {
  const { t } = useI18n();
  const f = useFormat();
  const rq = useRq();
  const problem = useProblemText();
  const waits = issue.key.startsWith('mbx.i.outbox');
  return (
    <Notice tone={issue.tone} title={t(issue.key, { p: name, time: issue.at === undefined ? '' : f.date(issue.at) })} texts={[...(issue.texts ?? []), ...(issue.problems ?? []).map(problem)]}>
      {waits && (
        <>
          <span>{t('mbx.i.outboxWhy', { p: name, used: f.known(archive?.outbox_mb, f.size), limit: f.known(outbox, f.size) })}</span>
          <Box component="pre" sx={{ m: 0, p: 1, borderRadius: '6px', bgcolor: rq.sheet, color: rq.ink, fontFamily: MONO, fontSize: 13, whiteSpace: 'pre-wrap' }}>
            {LOOK}
          </Box>
        </>
      )}
    </Notice>
  );
};

/** The problems of one programme. */
export const ProgrammeIssues = ({ p }: { p: ProgrammeState }) => (
  <>
    {p.issues.map((i, n) => (
      <IssueNotice key={n} issue={i} name={p.name} archive={p.archive} outbox={p.kept?.outbox} />
    ))}
  </>
);

/** A change that is asked for and not merged. */
export const PullNotice = ({ pull }: { pull: ConsolePull }) => {
  const { t } = useI18n();
  return (
    <Notice title={pull.title}>
      <span>
        {t('mbx.n.pull')}{' '}
        <Link to={pull.url} style={{ color: 'inherit', textDecoration: 'underline' }}>
          {t('mbx.n.seePull', { n: pull.number })}
        </Link>
      </span>
    </Notice>
  );
};

/** Why nothing is known of the file of a programme; nothing when it was read. */
export const NoFile = ({ p }: { p: ProgrammeState }) => {
  const { t } = useI18n();
  if (p.git === 'ok') return null;
  return (
    <Section>
      <EmptyState title={t(`mbx.g.${p.git}`, { p: p.name })}>{t(p.git === 'missing' ? 'mbx.g.missingWhy' : 'mbx.g.unknownWhy')}</EmptyState>
    </Section>
  );
};

/** What Keycloak says of a user now; and what it said before, when that is all there is. */
export const KeycloakPill = ({ now, before }: { now?: string; before?: string }) => {
  const { t } = useI18n();
  return (
    <Box component="span" sx={{ display: 'inline-grid', gap: 0.25, justifyItems: 'start' }}>
      <Pill tone={choose<Tone>([[now === 'ok', 'pos'], [now, 'neg']], 'neu')}>{t(now ? `mbx.kc.${now}` : 'mbx.unknown')}</Pill>
      {before && (
        <Typography variant="caption" color="text.secondary">
          {t('mbx.u.before', { state: t(`mbx.kc.${before}`) })}
        </Typography>
      )}
    </Box>
  );
};

/** The arrow between two steps: down on a narrow screen, to the right on a wide one. */
export const Arrow = () => {
  const rq = useRq();
  return (
    <Box component="svg" viewBox="0 0 24 24" fill="none" stroke={rq.control} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden sx={{ width: 18, height: 18, flex: 'none', alignSelf: 'center', transform: { xs: 'rotate(90deg)', lg: 'none' } }}>
      <path d="M4 12h15M13 6l6 6-6 6" />
    </Box>
  );
};
