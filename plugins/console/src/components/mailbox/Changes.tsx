import { Progress } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { MailboxesAnswer } from '../../mailbox';
import { fileNames, MARKS } from '../../mailboxForms';
import { PostError, useClusterRead } from '../../post';
import { useRq } from '../../theme/consoleTheme';
import { PendingChanges } from '../PendingChanges';
import { choose, EmptyState, Id, Pill, Section } from '../ui';
import { Count, failureOf, PullLink, RestoreWhy, Sending, useBasket } from './Basket';
import { filePath, PullTitle, Say, TwoColumns, useFocusHere, OFF } from './formParts';
import { useFormat } from './parts';

/**
 * A commit of main that touched files of the mailbox: a pull request with two of them is two versions, with its title. by: who asked
 * for it in the console, missing for one made by hand. now: those of its parts that git has now with the same content, in as many versions as had it. gone: the ones that it removed.
 */
export type Version = { sha: string; at: string; title: string; by?: string; pull?: { number: number; url: string }; parts: string[]; now: string[]; gone?: string[] };
/** GET /infra/mailboxes/:zone/:program/history, newest first. known false: GitHub did not answer. cut: there are older ones. */
export type History = { known: boolean; versions?: Version[]; cut?: boolean };
/** GET …/history/:sha?part=: what going back would do, as its pull request will say it. base: the rev that it was made over. */
type Preview = { title: string; marks: string[]; changes: string[]; base: string };

const isPreview = (x: unknown): x is Preview => {
  const p = x as Partial<Preview> | null;
  const texts = (v: unknown) => Array.isArray(v) && v.every(i => typeof i === 'string');
  return typeof p?.title === 'string' && typeof p.base === 'string' && texts(p.marks) && texts(p.changes);
};
const short = (sha: string) => sha.slice(0, 7);

/** The versions, read again every minute; what was read stays while it cannot be read again. */
function useHistory(zone: string, program: string) {
  const read = useRef(useClusterRead());
  const [state, setState] = useState<{ loading: boolean; versions?: Version[]; cut?: boolean; failed?: boolean; noFiles?: boolean }>({ loading: true });
  const last = useRef(0);
  const reload = useCallback(async () => {
    // a slow answer must not take the place of one that was asked for later
    const mine = ++last.current;
    const tell = (next: Parameters<typeof setState>[0]) => { if (mine === last.current) setState(next); };
    try {
      const h = (await read.current(`/infra/mailboxes/${encodeURIComponent(zone)}/${encodeURIComponent(program)}/history`)) as History;
      tell(h.known === true && Array.isArray(h.versions) ? { loading: false, versions: h.versions, cut: h.cut } : s => ({ ...s, loading: false, failed: true }));
    } catch (e) {
      // only the backend itself says that there is no folder in git: any other 404 is of a route or of somebody in the middle
      tell(e instanceof PostError && e.status === 404 && typeof e.answer.error === 'string' ? { loading: false, versions: [], noFiles: true } : s => ({ ...s, loading: false, failed: true }));
    }
  }, [zone, program]);
  useEffect(() => {
    reload();
    const every = setInterval(reload, 60_000);
    return () => clearInterval(every);
  }, [reload]);
  return { ...state, reload };
}

const useWhen = () => {
  const { t } = useI18n();
  const f = useFormat();
  return (at: string | undefined) => {
    const ms = Date.parse(at ?? '');
    return Number.isNaN(ms) ? t('mbf.v.whenUnknown') : f.date(ms);
  };
};

/** What the marks of the title mean here: what was taken away comes back. */
const Marks = ({ marks }: { marks: string[] }) => {
  const { t } = useI18n();
  const known = marks.map(m => m.replace(/[[\]]/g, ''));
  if (!known.length) return null;
  return (
    <Say tone="warn" title={t(known.some(m => m !== 'archive key' && MARKS.includes(m)) ? 'mbf.v.access' : 'mbf.v.look')}>
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {known.map(m => <li key={m}>{MARKS.includes(m) ? t(`mbf.v.m.${m}`) : `[${m}]`}</li>)}
      </Box>
    </Say>
  );
};

/** What going back to a version of a part would do, and its button. version: undefined when it is not in the list any more. onLook: read the versions again. */
const GoBack = ({ zone, program, part, commit, version, now, onLook }: { zone: string; program: string; part: string; commit: string; version?: Version; /** the newest one with what git has now of the part */ now?: Version; onLook: () => void }) => {
  const { t } = useI18n();
  const when = useWhen();
  const b = useBasket();
  const here = useFocusHere();
  const read = useRef(useClusterRead());
  const [asked, setAsked] = useState(0);
  const [found, setFound] = useState<{ preview?: Preview; failure?: ReturnType<typeof failureOf> }>({});
  const path = `/infra/mailboxes/${encodeURIComponent(zone)}/${encodeURIComponent(program)}/history/${commit}?part=${encodeURIComponent(part)}`;
  useEffect(() => {
    let alive = true;
    setFound({});
    read.current(path).then(x => (isPreview(x) ? { preview: x } : { failure: { part, problems: [] } }), e => ({ failure: failureOf(part, [], e) })).then(x => alive && setFound(x));
    return () => { alive = false; };
  }, [path, part, asked]);

  const { preview, failure } = found;
  const sent = b.failure?.part === part && b.failure.commit === commit ? b.failure : undefined;
  // its pull request is open: the list of them may not say it yet
  const opened = b.restored?.part === part && b.restored.commit === commit;
  const pull = b.waiting(part);
  const edits = b.edits(part).length;
  const file = fileNames([part]);
  const again = () => {
    b.look();
    onLook();
    setAsked(n => n + 1);
    // its button goes away
    here.current?.focus();
  };
  const Again = <Button size="small" variant="outlined" onClick={again}>{t('mbf.r.refresh')}</Button>;
  return (
    <Box ref={here} tabIndex={-1} role="region" aria-label={t('mbf.v.panel')} sx={{ outline: 'none', minWidth: 0 }}>
      <TwoColumns>
        <Section title={t('mbf.v.changes')}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
            <Typography color="text.secondary">{t('mbf.v.what', { file, commit: short(commit), date: when(version?.at) })}</Typography>
            {!preview && !failure && <div role="status">{t('mbf.v.looking')}</div>}
            {preview && !preview.changes.length && (
              <Say tone="warn">
                <span>{t('mbf.v.noLines')}</span>
                {[version, now].map(v => v?.pull && <PullLink key={v.sha} pull={v.pull} />)}
              </Say>
            )}
            {!!preview?.changes.length && (
              // the lines of the pull request, which is in English
              <Box component="ul" lang="en" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.5, overflowWrap: 'anywhere' }}>
                {preview.changes.map((line, i) => <li key={i}>{line.replace(/^- /, '').replace(/`/g, '')}</li>)}
              </Box>
            )}
          </Box>
        </Section>
        <Section title={t('mbf.says')}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
            {preview ? <PullTitle title={preview.title} marks={[]} path={filePath(zone, program, part)} /> : <Id>{filePath(zone, program, part)}</Id>}
            {preview && <Marks marks={preview.marks} />}
            {failure && (
              <Say tone="neg" stops title={t(failure.said === undefined || failure.later ? 'mbf.v.notKnown' : 'mbf.v.cannot')}>
                <RestoreWhy failure={failure} preview />
                {Again}
              </Say>
            )}
            {sent && (
              <Say tone="neg" stops title={t(sent.said === undefined ? 'mbf.r.network' : 'mbf.r.failed')}>
                <RestoreWhy failure={sent} />
                {Again}
              </Say>
            )}
            {pull && !failure && !sent && (
              <Say tone="warn" title={t('mbf.r.waiting')}>
                <span>{t('mbf.v.waitingWhy')}</span>
                <PullLink pull={pull} />
                {Again}
              </Say>
            )}
            {edits > 0 && <Say tone="info"><span><b><Count part={part} n={edits} /></b> {t('mbf.v.edits')}</span></Say>}
            {b.sending !== undefined && b.sending !== part && <Say tone="info"><Sending part={b.sending} /></Say>}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              <Button variant="contained" sx={OFF} disabled={!preview || !!sent || opened || !!pull || b.sending !== undefined} onClick={() => b.restore(part, commit, preview!.base)}>{t(b.sending === part ? 'mbf.r.sending' : 'mbf.ask')}</Button>
              <Button variant="outlined" onClick={() => b.goBack()}>{t('mbf.v.list')}</Button>
            </Box>
            <Typography variant="caption" color="text.secondary">{t('mbf.approve')}</Typography>
          </Box>
        </Section>
      </TwoColumns>
    </Box>
  );
};

/** One version: what, who, when and its files, each one with how it stands now. */
const Row = ({ v }: { v: Version }) => {
  const { t } = useI18n();
  const rq = useRq();
  const when = useWhen();
  const b = useBasket();
  return (
    <Box component="li" id={`mbv-${v.sha}`} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.75, py: 1.5, '& + &': { borderTop: `1px solid ${rq.rule}` } }}>
      <Box component="span" lang="en" sx={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{v.title}</Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.25, fontSize: 13, color: 'text.secondary', overflowWrap: 'anywhere' }}>
        <span>{when(v.at)}</span>
        {v.pull && <PullLink pull={v.pull} />}
        {v.by && <span>{t('mbf.v.by', { who: v.by })}</span>}
        <span>{t(v.pull ? 'mbf.v.commit' : 'mbf.v.commitAlone', { commit: short(v.sha) })}</span>
      </Box>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.5 }}>
        {v.parts.map(part => {
          const file = fileNames([part]);
          const now = v.now.includes(part);
          const gone = !!v.gone?.includes(part);
          return (
            <Box component="li" key={part} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.25, alignItems: 'center', minHeight: 32 }}>
              <Id>{file}</Id>
              {now && <Pill tone="pos">{t('mbf.v.same')}</Pill>}
              {gone && <Pill>{t('mbf.v.gone')}</Pill>}
              {!now && !gone && b.writable && (
                <Button id={`mbv-${v.sha}-${part}`} size="small" variant="outlined" aria-label={t('mbf.v.backOf', { file, commit: short(v.sha) })} onClick={() => b.goBack({ part, commit: v.sha })}>{t('mbf.v.back')}</Button>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
};

type Props = {
  zone: string; program: string;
  /** GET /infra/mailboxes: who may, and whether the open pull requests are known. Nothing while it is not known */
  answer?: MailboxesAnswer & { pullsKnown?: boolean };
};
const Page = ({ zone, program, answer }: Props) => {
  const { t } = useI18n();
  const b = useBasket();
  const { versions, cut, loading, failed, noFiles, reload } = useHistory(zone, program);
  if (b.restoring) {
    const { part, commit } = b.restoring;
    return <GoBack key={`${commit} ${part}`} zone={zone} program={program} part={part} commit={commit} version={versions?.find(v => v.sha === commit)} now={versions?.find(v => v.now.includes(part))} onLook={reload} />;
  }
  const why = choose([[!answer, 'unknown'], [!answer?.allowed, 'reader'], [!answer?.writable, 'readOnly']], '');
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2.5 }}>
      {(!answer || answer.known === false || answer.pullsKnown === false) && <Say tone="warn">{t('mbf.v.pullsUnknown')}</Say>}
      <PendingChanges plugin="cluster" path="/pulls?repo=infra" match={`console/mailbox-${zone}-${program}-`} refresh={b.opened} applies={t('mbf.v.applies')} always onCancelled={() => { b.look(); reload(); }} />
      <Section title={t('mbf.v.title')}>
        {loading && <Progress />}
        {!loading && !versions && <EmptyState title={t('mbf.v.unknown')} action={<Button size="small" variant="outlined" onClick={reload}>{t('mbf.r.refresh')}</Button>}>{t('mbf.v.unknownWhy')}</EmptyState>}
        {versions && failed && <Say tone="warn">{t('mbf.v.old')}</Say>}
        {versions?.length === 0 && <EmptyState title={t(noFiles ? 'mbf.v.noFiles' : 'mbf.v.none')}>{t('mbf.v.noneWhy')}</EmptyState>}
        {!!versions?.length && (
          <>
            <Typography variant="body2" color="text.secondary">{t('mbf.v.sub')}</Typography>
            {why && <Typography variant="body2" sx={{ mt: 1 }}>{t(`mbf.v.why.${why}`)}</Typography>}
            <Box component="ul" aria-label={t('mbf.v.title')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {versions.map(v => <Row key={v.sha} v={v} />)}
            </Box>
            {cut && <Typography variant="body2" color="text.secondary">{t('mbf.v.cut')}</Typography>}
          </>
        )}
      </Section>
    </Box>
  );
};
/** The changes of a mailbox: the pull requests that are open, the versions that git had, and going back to one. Inside BasketProvider. */
export const Changes = (props: Props) => <Page key={`${props.zone}/${props.program}`} {...props} />;
