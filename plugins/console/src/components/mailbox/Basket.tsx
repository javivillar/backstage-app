import { Link } from '@backstage/core-components';
import type { Edit, Identity, MailboxFile, Parts, Problem } from '@internal/backstage-plugin-mailbox-common';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import Typography from '@mui/material/Typography';
import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';
import { useHref } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { editName, fileNames, type FormProblem, rebase, reviewOf, startFile, takeOut } from '../../mailboxForms';
import { PostError, useClusterPost } from '../../post';
import type { ConsolePull } from '../../zone';
import { choose, Section } from '../ui';
import { filePath, Lines, Problems, PullTitle, Say, TwoColumns, useFocusHere, useProblemText } from './formParts';

/** The files of git, as GET /infra/mailboxes gives the parts of a mailbox. */
export type GitParts = Record<string, { file?: MailboxFile; rev?: string; unread?: boolean | string }>;
/** The edits of one part, with the file that they were made over: its version (rev, empty for a new file) and what it had. */
type Slot = { edits: Edit[]; base: string; file?: MailboxFile; /** channels whose files would go sooner than in the file it was put over: to accept again */ sooner?: string[] };
type Slots = Record<string, Slot>;
/** What is not sent yet of each mailbox, by the address of its page: it is still there after Back and forth. Only in memory. */
export const baskets = new Map<string, Slots>();

/** Why it was not sent. code: of the backend; said: its words; neither when it is not known whether it was opened; later: something cannot be known now. */
type Failure = { part: string; code?: string; said?: string; later?: boolean; tooBig?: boolean; problems: FormProblem[]; /** the edit that cannot be done */ edit?: Edit };
type Basket = {
  writable: boolean;
  edits: (part: string) => Edit[];
  /** the files to edit a part over: git, with that part as it was when its edits began */
  partsOf: (part: string) => Parts;
  /** the parts whose file in git cannot be read */
  unread: string[];
  /** false while git does not answer */
  known: boolean;
  /** the part that is being sent: until it ends no edit is taken */
  sending?: string;
  /** keep an edit and go on. False: it was not taken, so the form stays open */
  add: (part: string, edit: Edit) => boolean;
  /** keep an edit and open its pull request; with others before it, or if it cannot be sent, the review opens instead. False: as add */
  ask: (part: string, edit: Edit) => boolean;
  /** the part whose review is open */
  reviewing?: string;
  review: (part: string) => void;
  close: () => void;
  /** do something that loses the edits, asking first; parts: which ones (all, if it does not say) */
  guard: (go: () => void, parts?: string[]) => void;
};
type Inside = Basket & {
  zone: string; program: string; identity?: Omit<Identity, 'part'>;
  slots: Slots; pullsKnown: boolean; failure?: Failure;
  sent?: { number: number; url: string }; news?: { part: string; lost: Edit[] }; seen: () => void;
  moved: (part: string) => boolean; waiting: (part: string) => ConsolePull | undefined;
  send: (part: string) => void; take: (part: string, index: number) => void; rebaseOn: (part: string) => void; reload: () => void;
};
const Ctx = createContext<Inside | undefined>(undefined);
const useInside = () => {
  const inside = useContext(Ctx);
  if (!inside) throw new Error('BasketProvider is missing');
  return inside;
};
export const useBasket = (): Basket => useInside();

type Props = PropsWithChildren<{
  zone: string; program: string;
  /** the address of the pages of this mailbox: a link out of it loses the edits (mailboxPath) */
  path: string;
  /** nothing while git does not answer (known: false) */
  parts?: GitParts;
  /** the open pull requests of this mailbox, with their part (mailboxPulls) */
  pulls: Array<ConsolePull & { part: string }>;
  /** pullsKnown of the backend: false when GitHub did not say which ones are open */
  pullsKnown?: boolean;
  /** allowed && writable of the backend: writable alone is true for a reader too */
  writable: boolean;
  /** which mailbox it is, for one that has no file yet */
  identity?: Omit<Identity, 'part'>;
  /** read git and the pull requests again */
  reload: () => void;
}>;

/** The codes that the pages word themselves: mbf.x.<code>. */
const CODES = ['changed', 'pending', 'request', 'edit', 'problems', 'unread', 'noSpace', 'noProgramme', 'noMailbox', 'noCommit', 'tooLarge', 'same'];
function failureOf(part: string, edits: Edit[], e: unknown): Failure {
  // only the words of the backend say that it was not opened: a 5xx of somebody in the middle, or of a program that broke, does not
  if (!(e instanceof PostError) || (e.status >= 500 && typeof e.answer.error !== 'string')) return { part, problems: [] };
  const { code, problem, problems, index } = e.answer as { code?: string; problem?: Problem; problems?: Record<string, Problem[]>; index?: number };
  const all = Object.entries(problems ?? {}).flatMap(([p, list]) => list.map((x): FormProblem => (p === part ? x : { key: x.key, vars: { ...x.vars, part: p } })));
  return { part, code: CODES.find(c => c === code), said: e.message, later: !code && e.status >= 500, tooBig: e.status === 413, problems: problem ? [problem] : all, edit: index === undefined ? undefined : edits[index] };
}

const filesOf = (parts: GitParts | undefined): Parts => Object.fromEntries(Object.entries(parts ?? {}).flatMap(([p, { file }]) => (file ? [[p, file]] : [])));

const Count = ({ part, n }: { part: string; n: number }) => {
  const { t } = useI18n();
  return <>{part === 'zone' ? t('mbf.b.space') : t(n === 1 ? 'mbf.b.one' : 'mbf.b.many', { n, part })}</>;
};

const Sending = ({ part }: { part: string }) => {
  const { t } = useI18n();
  return <>{part === 'zone' ? t('mbf.b.sendingSpace') : t('mbf.b.sending', { part })}</>;
};
/** The files that stop a part when they cannot be read: its own, and the one of the zone. */
const cannotRead = (unread: string[], part: string) => unread.filter(p => p === part || p === 'zone');

const Provider = ({ zone, program, path, parts, pulls, pullsKnown = true, writable, identity, reload, children }: Props) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const here = useHref(path);
  const [slots, setSlots] = useState<Slots>(() => baskets.get(path) ?? {});
  // what was kept a moment ago, for what runs in the same event
  const now = useRef(slots);
  const busy = useRef(false);
  const [reviewing, setReviewing] = useState<string>();
  const [sending, setSending] = useState<string>();
  const [failure, setFailure] = useState<Failure>();
  const [sent, setSent] = useState<Inside['sent']>();
  const [news, setNews] = useState<Inside['news']>();
  const [leaving, setLeaving] = useState<{ parts: string[]; go: () => void }>();

  const keep = (part: string, slot: Slot | undefined) => {
    // from what is kept, and not from here: this may end after the page was left and opened again
    const { [part]: _, ...rest } = baskets.get(path) ?? {};
    now.current = slot?.edits.length ? { ...rest, [part]: slot } : rest;
    baskets.set(path, now.current);
    setSlots(now.current);
    if (!slot?.edits.length) setReviewing(r => (r === part ? undefined : r));
  };
  const revOf = (part: string) => parts?.[part]?.rev ?? '';
  const partsOf = (part: string): Parts => {
    const { [part]: mine, ...others } = filesOf(parts);
    const file = now.current[part] ? now.current[part].file : mine;
    return file ? { ...others, [part]: file } : others;
  };
  const unread = Object.keys(parts ?? {}).filter(p => parts![p].unread);
  const moved = (part: string) => !!parts && !!now.current[part] && now.current[part].base !== revOf(part);
  const waiting = (part: string) => pulls.find(p => p.part === part && !p.merged);
  const ready = (part: string) => {
    const slot = now.current[part];
    if (!writable || !parts || !slot || cannotRead(unread, part).length || moved(part) || waiting(part)) return false;
    const r = reviewOf(partsOf(part), part, slot.edits, identity, unread);
    return r.changes && !r.problems.length;
  };

  const put = (part: string, edit: Edit) => {
    const slot = now.current[part] ?? { edits: [], base: revOf(part), file: parts?.[part]?.file };
    // the space has all the limits: a new one takes the place of the one before
    keep(part, { ...slot, edits: part === 'zone' ? [edit] : [...slot.edits, edit] });
    setSent(undefined);
    setNews(undefined);
    setFailure(undefined);
  };
  /** The space is of the zone, and only it. Nothing enters while something is being sent: it would go out with it. */
  const fits = (part: string, edit: Edit) => writable && !busy.current && (part === 'zone') === (edit.kind === 'space.set');
  const send = async (part: string) => {
    if (busy.current || !ready(part)) return;
    busy.current = true;
    setSending(part);
    setFailure(undefined);
    const { base, edits } = now.current[part];
    try {
      const { pull } = await post('/infra/mailboxes', { zone, program, part, base, edits });
      if (!pull?.number) throw new Error('an answer without a pull request');
      keep(part, undefined);
      setNews(undefined);
      setSent(pull);
    } catch (e) {
      // the edits stay; what git has now says whether the file changed or something is waiting
      setFailure(failureOf(part, edits, e));
    } finally {
      busy.current = false;
      setSending(undefined);
      reload();
    }
  };

  const value: Inside = {
    zone, program, identity, writable, slots, known: !!parts, pullsKnown, reviewing, sending, failure, sent, news, moved, waiting, partsOf, unread, reload, send,
    edits: part => slots[part]?.edits ?? [],
    seen: () => setNews(undefined),
    add: (part, edit) => {
      if (!fits(part, edit)) return false;
      put(part, edit);
      return true;
    },
    ask: (part, edit) => {
      if (!fits(part, edit)) return false;
      const first = !now.current[part];
      put(part, edit);
      setReviewing(part);
      if (first) send(part);
      return true;
    },
    review: part => { setSent(undefined); setReviewing(part); },
    close: () => setReviewing(undefined),
    guard: (go, only) => {
      const lost = Object.keys(now.current).filter(p => !only || only.includes(p));
      if (writable && lost.length) setLeaving({ parts: lost, go });
      else go();
    },
    take: (part, index) => {
      const slot = now.current[part];
      const start = startFile(partsOf(part), part, identity);
      if (!slot || !start || busy.current) return;
      setFailure(undefined);
      keep(part, { ...slot, edits: takeOut(start, slot.edits, index).edits });
    },
    rebaseOn: part => {
      const slot = now.current[part];
      const next = startFile(filesOf(parts), part, identity);
      const old = startFile(partsOf(part), part, identity);
      if (!slot || !next || !old || busy.current) return;
      const { edits, lost, sooner } = rebase(old, next, slot.edits);
      setFailure(undefined);
      setNews({ part, lost });
      keep(part, { edits, base: revOf(part), file: parts?.[part]?.file, sooner });
    },
  };

  const any = writable && Object.keys(slots).length > 0;
  useEffect(() => {
    if (!any) return undefined;
    const stop = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [any]);

  // The router of Backstage cannot stop a navigation, so the links are looked at before it sees them: one that leaves the
  // mailbox, or goes to another programme, asks first.
  useEffect(() => {
    const look = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const to = new URL(a.href, window.location.href);
      if (!to.protocol.startsWith('http')) return;
      const stays = to.origin === window.location.origin && (to.pathname === here || to.pathname.startsWith(`${here}/`));
      const programme = to.searchParams.get('programme');
      const lost = writable ? Object.keys(now.current).filter(p => !stays || (programme !== null && p !== programme && p !== 'zone')) : [];
      if (!lost.length) {
        setReviewing(undefined);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setLeaving({ parts: lost, go: () => a.click() });
    };
    document.addEventListener('click', look, true);
    return () => document.removeEventListener('click', look, true);
  }, [here, writable]);

  // what it asked about was sent meanwhile
  const asksNothing = !!leaving && !sending && !leaving.parts.some(p => slots[p]);
  useEffect(() => { if (asksNothing) setLeaving(undefined); }, [asksNothing]);

  const discard = () => {
    if (busy.current) return;
    const { parts: lost, go } = leaving!;
    lost.forEach(p => keep(p, undefined));
    setLeaving(undefined);
    go();
  };
  return (
    <Ctx.Provider value={value}>
      {children}
      <Dialog open={!!leaving} onClose={() => setLeaving(undefined)} aria-labelledby="mbf-leave" aria-describedby="mbf-leave-why">
        <DialogTitle id="mbf-leave">{t('mbf.b.leave')}</DialogTitle>
        <DialogContent id="mbf-leave-why">
          {leaving?.parts.filter(p => slots[p] && p !== sending).map(p => <Typography key={p}><Count part={p} n={slots[p]?.edits.length ?? 0} /></Typography>)}
          {sending ? <Typography><Sending part={sending} /></Typography> : <Typography>{t('mbf.b.leaveWhy')}</Typography>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLeaving(undefined)}>{t('mbf.b.stay')}</Button>
          <Button variant="contained" color="error" disabled={!!sending} onClick={discard}>{t('mbf.b.go')}</Button>
        </DialogActions>
      </Dialog>
    </Ctx.Provider>
  );
};
/** Keeps the edits that are not sent yet of a mailbox. Around its pages, so they are there in every tab. */
export const BasketProvider = (props: Props) => <Provider key={props.path} {...props} />;

const PullLink = ({ pull }: { pull: { number: number; url: string } }) => {
  const { t } = useI18n();
  return <Link to={pull.url} style={{ color: 'inherit', textDecoration: 'underline' }}>{t('mbf.b.see', { n: pull.number })}</Link>;
};

const useEditName = () => {
  const { t } = useI18n();
  return (e: Edit) => { const { key, vars } = editName(e); return t(`mbf.d.${key}`, vars); };
};

/** "2 edits of sirtap not sent yet", and the pull request that was just opened. For every page of the mailbox. */
export const BasketBar = () => {
  const { t } = useI18n();
  const { writable, slots, reviewing, sending, sent, news, seen, review, guard } = useInside();
  const name = useEditName();
  if (!writable) return null;
  const parts = Object.keys(slots).filter(p => p !== reviewing && p !== sending);
  // with edits left, the review says it
  const lost = news && !slots[news.part] ? news : undefined;
  return (
    <>
      <div role="status">
        {sent && (
          <Say tone="pos">
            <span>
              {t('mbf.b.sent', { n: sent.number })} {sent.url && <PullLink pull={sent} />}
            </span>
          </Say>
        )}
        {sending && (
          <Say tone="info">
            <span><Sending part={sending} /></span>
            <span id="mbf-sending">{t('mbf.b.sendingWait')}</span>
          </Say>
        )}
        {!!lost?.lost.length && (
          <Say tone="warn" title={t('mbf.b.allLost', { part: lost.part })}>
            <span>{t('mbf.r.lost', { what: lost.lost.map(name).join(', ') })}</span>
            <Button size="small" variant="outlined" onClick={seen}>{t('mbf.b.understood')}</Button>
          </Say>
        )}
      </div>
      {parts.map(part => (
        <Box key={part} role="region" aria-label={`${t('mbf.b.name')}: ${part}`}>
          <Say tone="warn">
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', width: '100%' }}>
              <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
                <Box component="b" sx={{ fontWeight: 600 }}><Count part={part} n={slots[part].edits.length} /></Box> {t('mbf.b.until')}
              </Box>
              <Button size="small" variant="contained" onClick={() => review(part)}>{t('mbf.b.review')}</Button>
              <Button size="small" color="inherit" disabled={!!sending} aria-describedby={sending ? 'mbf-sending' : undefined} onClick={() => guard(() => undefined, [part])}>{t('mbf.b.discard')}</Button>
            </Box>
          </Say>
        </Box>
      ))}
    </>
  );
};

const Failed = ({ failure }: { failure: Failure }) => {
  const { t } = useI18n();
  const name = useEditName();
  const problem = useProblemText();
  const { reload, unread } = useInside();
  const { code, said, later, tooBig, problems, edit } = failure;
  // a cause is only given when the backend is sure of it
  const why = choose([[!!code, t(`mbf.x.${code}`)], [!!tooBig, t('mbf.r.tooBig')], [!!later, t('mbf.r.later')]], said ?? t('mbf.r.networkWhy'));
  return (
    <Say tone="neg" stops title={t(said === undefined ? 'mbf.r.network' : 'mbf.r.failed')}>
      <span>{why} </span>
      {code === 'unread' && unread.length > 0 && <span>{t('mbf.r.unread', { files: fileNames(unread) })}</span>}
      {edit ? <span>{name(edit)}: {problems.map(problem).join('. ')}. </span> : problems.length > 0 && <Problems list={problems} />}
      <span>{t('mbf.r.kept')}</span>
      <Button size="small" variant="outlined" onClick={reload}>{t('mbf.r.refresh')}</Button>
    </Say>
  );
};

/** What stops the pull request, one thing at a time: the first is the one to do first. */
const Stops = ({ part, onRebase }: { part: string; onRebase: () => void }) => {
  const { t } = useI18n();
  const { failure, known, unread, moved, waiting, reload, sending } = useInside();
  const bad = cannotRead(unread, part);
  const pull = waiting(part);
  if (sending) return null;
  if (!known) return <Say tone="warn" stops title={t('sad.gitUnread')}>{t('sad.gitUnreadWhy')} {t('mbf.r.kept')}</Say>;
  if (bad.length) return <Say tone="neg" stops title={t('mbf.stops')}><span>{t('mbf.x.unread')} {t('mbf.r.kept')}</span><span>{t('mbf.r.unread', { files: fileNames(bad) })}</span></Say>;
  if (pull) {
    return (
      <Say tone="warn" stops title={t('mbf.r.waiting')}>
        <span>{t('mbf.r.waitingWhy')} {t('mbf.r.kept')}</span>
        <PullLink pull={pull} />
        <Button size="small" variant="outlined" onClick={reload}>{t('mbf.r.refresh')}</Button>
      </Say>
    );
  }
  if (moved(part)) {
    return (
      <Say tone="warn" stops title={t('mbf.r.moved')}>
        <span>{t('mbf.r.movedWhy')}</span>
        <Button size="small" variant="outlined" onClick={onRebase}>{t('mbf.r.rebase')}</Button>
      </Say>
    );
  }
  return failure?.part === part ? <Failed failure={failure} /> : null;
};

const Review = ({ part }: { part: string }) => {
  const { t } = useI18n();
  const name = useEditName();
  const here = useFocusHere();
  const b = useInside();
  const [taking, setTaking] = useState<number>();
  const [agreed, setAgreed] = useState('');
  const { partsOf, identity, sending, news, zone, program } = b;
  const { edits, sooner = [] } = b.slots[part];
  // only of what is still in the basket
  const early = sooner.filter(c => edits.some(e => e.kind === 'channel.change' && e.name === c && e.keep_hours !== undefined)).join(', ');
  const files = partsOf(part);
  const review = reviewOf(files, part, edits, identity, b.unread);
  const readable = b.known && !cannotRead(b.unread, part).length;
  const start = startFile(files, part, identity);
  const alsoOut = (i: number) => (start ? takeOut(start, edits, i).lost : []);
  const out = (i: number, sure = false) => {
    if (!sure && alsoOut(i).length) {
      setTaking(i);
      return;
    }
    setTaking(undefined);
    b.take(part, i);
    // its button is gone
    here.current?.focus();
  };
  const said = news?.part === part ? news : undefined;
  const stopped = !!sending || !readable || agreed !== early || b.moved(part) || !!b.waiting(part) || !!review.problems.length || !review.changes;
  return (
    <Box ref={here} tabIndex={-1} role="region" aria-label={t('mbf.r.title')} sx={{ outline: 'none', minWidth: 0 }}>
      <TwoColumns>
        <Section title={t('mbf.r.title')}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
            <Typography color="text.secondary">{t(part === 'zone' ? 'mbf.r.zone' : 'mbf.r.sub', { part })}</Typography>
            {review.items.map(({ edit, lines }, i) => (
              <Box key={i} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.75 }}>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'baseline', justifyContent: 'space-between' }}>
                  <Typography component="h3" sx={{ fontSize: 14, fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>{name(edit)}</Typography>
                  <Button size="small" disabled={!!sending} aria-label={t('mbf.r.outOf', { what: name(edit) })} onClick={() => out(i)} sx={{ flex: 'none' }}>{t('mbf.r.out')}</Button>
                </Box>
                {review.failed === i && <Typography color="error">{t('mbf.r.cannot')}</Typography>}
                <Lines lines={lines} />
                {taking === i && (
                  <Say tone="warn" stops>
                    <span>{t('mbf.r.outAlso', { what: alsoOut(i).map(name).join(', ') })}</span>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                      <Button size="small" variant="contained" disabled={!!sending} onClick={() => out(i, true)}>{t('mbf.r.outYes')}</Button>
                      <Button size="small" color="inherit" onClick={() => setTaking(undefined)}>{t('mbf.r.keep')}</Button>
                    </Box>
                  </Say>
                )}
              </Box>
            ))}
          </Box>
        </Section>
        <Section title={t('mbf.says')}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
            <PullTitle title={review.title} marks={review.marks} path={filePath(zone, program, part)} />
            {said && (
              <div role="status">
                <Say tone="info">
                  <span>{t('mbf.r.rebased')}</span>
                  {said.lost.length > 0 && <span>{t('mbf.r.lost', { what: said.lost.map(name).join(', ') })}</span>}
                </Say>
              </div>
            )}
            <Stops part={part} onRebase={() => { setAgreed(''); b.rebaseOn(part); here.current?.focus(); }} />
            {b.known && !b.pullsKnown && !sending && <Say tone="info">{t('mbf.r.pullsUnknown')}</Say>}
            {readable && review.problems.length > 0 && <Say tone="neg" stops title={t('mbf.stops')}><Problems list={review.problems} /></Say>}
            {readable && !review.problems.length && !review.changes && <Say tone="warn" stops>{t('mbf.r.nothing')}</Say>}
            {early && (
              <Say tone="warn">
                <FormControlLabel control={<Checkbox size="small" color="default" checked={agreed === early} onChange={e => setAgreed(e.target.checked ? early : '')} sx={{ color: 'inherit' }} />} label={t('mbf.ok.sooner', { channel: early })} />
              </Say>
            )}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              <Button variant="contained" disabled={stopped} onClick={() => b.send(part)}>{t(sending === part ? 'mbf.r.sending' : 'mbf.ask')}</Button>
              <Button variant="outlined" onClick={b.close}>{t('mbf.r.back')}</Button>
            </Box>
            <Typography variant="caption" color="text.secondary">{t('mbf.approve')}</Typography>
          </Box>
        </Section>
      </TwoColumns>
    </Box>
  );
};
/** The edits of the part that is being reviewed, before they are sent. Nothing when there is no review open. */
export const BasketReview = () => {
  const { reviewing, slots, writable } = useInside();
  return writable && reviewing && slots[reviewing] ? <Review key={reviewing} part={reviewing} /> : null;
};
