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
import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useHref } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { editName, fileNames, type FormProblem, rebase, reviewOf, startFile, takeOut } from '../../mailboxForms';
import { PostError, useClusterPost } from '../../post';
import type { ConsolePull } from '../../zone';
import { choose, Section } from '../ui';
import { filePath, Lines, Problems, PullTitle, Say, TwoColumns, useFocusHere, useProblemText, OFF } from './formParts';

/** The files of git, as GET /infra/mailboxes gives the parts of a mailbox. */
export type GitParts = Record<string, { file?: MailboxFile; rev?: string; unread?: boolean | string }>;
/** The edits of one part, with the file that they were made over: its version (rev, empty for a new file) and what it had. */
type Slot = { edits: Edit[]; base: string; file?: MailboxFile; /** channels whose files would go sooner than in the file it was put over: to accept again */ sooner?: string[]; /** the last request with them was not opened, or nobody knows */ ended?: 'refused' | 'unknown' };
type Slots = Record<string, Slot>;
/** Why it was not sent. code: of the backend; said: its words; neither when it is not known whether it was opened; later: something cannot be known now. */
type Failure = { part: string; /** it was to go back to this version, and not to send edits */ commit?: string; code?: string; said?: string; later?: boolean; tooBig?: boolean; problems: FormProblem[]; /** the edit that cannot be done */ edit?: Edit };
/** What is not sent yet of a mailbox, what is on its way, and how the last one ended. */
type Kept = {
  slots: Slots;
  sending?: { part: string };
  failure?: Failure; sent?: { number: number; url: string; /** it goes back to this version */ back?: Basket['restoring'] }; news?: { part: string; lost: Edit[] };
};
const EMPTY: Kept = { slots: {} };
/**
 * That of each mailbox, by the address of its page. Only in memory, and outside the page: a request does not stop because the
 * page was left, so the one that is opened again (or another one that is open) goes on from here.
 */
const kept = new Map<string, Kept>();
const pages = new Set<() => void>();
const tell = () => pages.forEach(f => f());
export const baskets = {
  get: (path: string): Kept => kept.get(path) ?? EMPTY,
  update(path: string, change: Partial<Kept>) {
    kept.set(path, { ...baskets.get(path), ...change });
    tell();
  },
  clear() {
    kept.clear();
    tell();
  },
};
const follow = (page: () => void) => {
  pages.add(page);
  return () => { pages.delete(page); };
};
/** How many pages of each mailbox are open. */
const opened = new Map<string, number>();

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
  /** the version of a part that is looked at, to go back to it */
  restoring?: { part: string; commit: string };
  /** look at one, or stop looking at it */
  goBack: (to?: { part: string; commit: string }) => void;
  /** open the pull request that leaves the part as that version. base: the rev that its preview was made over */
  restore: (part: string, commit: string, base: string) => void;
  /** how the return to a version ended, when no pull request is known */
  failure?: Failure;
  /** the open pull request of a part */
  waiting: (part: string) => ConsolePull | undefined;
  /** the last pull request that was opened here */
  opened?: number;
  /** the version that the last one goes back to, if it does */
  restored?: Basket['restoring'];
  /** forget how the last one ended, also the one that was opened, and read git again */
  look: () => void;
  /** do something that loses the edits, asking first; parts: which ones (all, if it does not say) */
  guard: (go: () => void, parts?: string[]) => void;
};
type Inside = Basket & {
  zone: string; program: string; identity?: Omit<Identity, 'part'>;
  slots: Slots; pullsKnown: boolean; sent?: Kept['sent']; news?: Kept['news']; seen: () => void;
  moved: (part: string) => boolean;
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
const isProblem = (x: unknown): x is Problem => typeof (x as Problem | null)?.key === 'string';
export function failureOf(part: string, edits: Edit[], e: unknown): Failure {
  // only the words of the backend say that it was not opened: a 5xx of somebody in the middle, or of a program that broke, does not
  if (!(e instanceof PostError) || (e.status >= 500 && typeof e.answer.error !== 'string')) return { part, problems: [] };
  const { code, problem, problems, index } = e.answer as { code?: string; problem?: unknown; problems?: Record<string, unknown>; index?: number };
  const all = Object.entries(problems ?? {}).flatMap(([p, list]) => (Array.isArray(list) ? list.filter(isProblem) : []).map((x): FormProblem => (p === part ? x : { key: x.key, vars: { ...x.vars, part: p } })));
  return { part, code: CODES.find(c => c === code), said: e.message, later: !code && e.status >= 500, tooBig: e.status === 413, problems: isProblem(problem) ? [problem] : all, edit: index === undefined ? undefined : edits[index] };
}

const filesOf = (parts: GitParts | undefined): Parts => Object.fromEntries(Object.entries(parts ?? {}).flatMap(([p, { file }]) => (file ? [[p, file]] : [])));

export const Count = ({ part, n }: { part: string; n: number }) => {
  const { t } = useI18n();
  return <>{part === 'zone' ? t('mbf.b.space') : t(n === 1 ? 'mbf.b.one' : 'mbf.b.many', { n, part })}</>;
};

export const Sending = ({ part }: { part: string }) => {
  const { t } = useI18n();
  return <>{part === 'zone' ? t('mbf.b.sendingSpace') : t('mbf.b.sending', { part })}</>;
};
/** The files that stop a part when they cannot be read: its own, and the one of the zone. */
const cannotRead = (unread: string[], part: string) => unread.filter(p => p === part || p === 'zone');

const sameVersion = (a: Basket['restoring'], b: Basket['restoring']) => !!a && a.part === b?.part && a.commit === b.commit;

const Provider = ({ zone, program, path, parts, pulls, pullsKnown = true, writable, identity, reload, children }: Props) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const here = useHref(path);
  const { slots, sending: way, failure, sent, news } = useSyncExternalStore(follow, () => baskets.get(path));
  const sending = way?.part;
  // what is kept at this moment, for what runs in the same event
  const now = () => baskets.get(path);
  const update = (change: Partial<Kept>) => baskets.update(path, change);
  const [open, setReviewing] = useState<string>();
  // its edits may have left from another page
  const reviewing = open !== undefined && slots[open] ? open : undefined;
  // had: what had been asked for when it was opened
  const back = sent?.back;
  const [version, setRestoring] = useState<{ part: string; commit: string; had?: Basket['restoring'] }>();
  // its pull request closes it, also in a page that was opened while it was on its way; opened after that, it stays
  const ended = !!version && version.had !== back && sameVersion(version, back);
  // while drawing, as React asks for: hidden alone, it would be there again when what was sent is forgotten
  if (ended) setRestoring(undefined);
  const restoring = writable && !ended ? version : undefined;
  const [leaving, setLeaving] = useState<{ parts: string[]; go: () => void }>();

  const keep = (part: string, slot: Slot | undefined) => {
    const { [part]: _, ...rest } = now().slots;
    update({ slots: slot?.edits.length ? { ...rest, [part]: slot } : rest });
  };
  const revOf = (part: string) => parts?.[part]?.rev ?? '';
  const partsOf = (part: string): Parts => {
    const { [part]: mine, ...others } = filesOf(parts);
    const file = now().slots[part] ? now().slots[part].file : mine;
    return file ? { ...others, [part]: file } : others;
  };
  const unread = Object.keys(parts ?? {}).filter(p => parts![p].unread);
  const moved = (part: string) => !!parts && !!now().slots[part] && now().slots[part].base !== revOf(part);
  const waiting = (part: string) => pulls.find(p => p.part === part && !p.merged);
  const ready = (part: string) => {
    const slot = now().slots[part];
    if (!writable || !parts || !slot || cannotRead(unread, part).length || moved(part) || waiting(part)) return false;
    const r = reviewOf(partsOf(part), part, slot.edits, identity, unread);
    return r.changes && !r.problems.length;
  };

  /** An edit says nothing of a return to a version that may have been opened or not: it stays until it is looked at. */
  const doubt = () => { const { failure: last } = now(); return last?.commit && last.said === undefined ? last : undefined; };
  const put = (part: string, edit: Edit) => {
    const slot = now().slots[part] ?? { edits: [], base: revOf(part), file: parts?.[part]?.file };
    // the space has all the limits: a new one takes the place of the one before
    keep(part, { ...slot, ended: slot.ended === 'unknown' ? slot.ended : undefined, edits: part === 'zone' ? [edit] : [...slot.edits, edit] });
    update({ sent: undefined, news: undefined, failure: doubt() });
  };
  /** The space is of the zone, and only it. Nothing enters while something is being sent: it would go out with it. */
  const fits = (part: string, edit: Edit) => writable && !now().sending && (part === 'zone') === (edit.kind === 'space.set');
  /** One request at a time, of edits or to go back to a version (commit): the pull request of one would stop the other. */
  const request = async (part: string, base: string, what: { edits: Edit[]; commit?: undefined } | { commit: string; edits?: undefined }) => {
    const { edits, commit } = what;
    const mine = { part };
    update({ sending: mine, failure: commit ? undefined : doubt(), sent: undefined });
    const end = (change: Partial<Kept>) => { if (now().sending === mine) update({ ...change, sending: undefined }); };
    // the edits stay; what git has now says whether the file changed or something is waiting
    const failed = (why: Failure) => {
      const { [part]: slot, ...rest } = now().slots;
      const told: Slots = slot && edits ? { ...rest, [part]: { ...slot, ended: why.said === undefined ? 'unknown' : 'refused' } } : now().slots;
      end({ failure: { ...why, commit }, slots: told });
    };
    try {
      const { pull } = await post(commit ? '/infra/mailboxes/restore' : '/infra/mailboxes', { zone, program, part, base, ...what });
      if (!pull?.number) throw new Error('an answer without a pull request');
      if (commit === undefined) {
        // only what was sent leaves
        const { [part]: slot, ...rest } = now().slots;
        const left = slot?.edits.filter(e => !edits.includes(e)) ?? [];
        end({ slots: left.length ? { ...rest, [part]: { ...slot, edits: left, ended: undefined } } : rest, news: undefined, sent: pull });
      } else {
        end({ sent: { ...pull, back: { part, commit } } });
      }
    } catch (e) {
      failed(failureOf(part, edits ?? [], e));
    } finally {
      // whatever broke above: it never stays on its way
      failed({ part, problems: [] });
    }
  };
  const send = (part: string) => {
    if (!now().sending && ready(part)) request(part, now().slots[part].base, { edits: now().slots[part].edits });
  };
  // when something ends every open page reads git again, also one that was opened meanwhile
  const again = useRef(reload);
  again.current = reload;
  const was = useRef(sending);
  useEffect(() => {
    if (was.current && !sending) again.current();
    was.current = sending;
  }, [sending]);
  // how it ended is told until the last page is left; what is on its way, by the next one
  useEffect(() => {
    opened.set(path, (opened.get(path) ?? 0) + 1);
    return () => {
      opened.set(path, opened.get(path)! - 1);
      const { slots: left, sending: going } = baskets.get(path);
      if (!opened.get(path) && !going) baskets.update(path, { slots: left, sent: undefined, news: undefined, failure: undefined });
    };
  }, [path]);
  useEffect(() => { if (open !== undefined && !reviewing) setReviewing(undefined); }, [open, reviewing]);

  const value: Inside = {
    zone, program, identity, writable, slots, known: !!parts, pullsKnown, reviewing, sending, failure, sent, news, moved, waiting, partsOf, unread, reload, send,
    edits: part => slots[part]?.edits ?? [],
    seen: () => update({ news: undefined }),
    add: (part, edit) => {
      if (!fits(part, edit)) return false;
      put(part, edit);
      return true;
    },
    ask: (part, edit) => {
      if (!fits(part, edit)) return false;
      const first = !now().slots[part];
      put(part, edit);
      setReviewing(part);
      if (first) send(part);
      return true;
    },
    review: part => { update({ sent: undefined }); setRestoring(undefined); setReviewing(part); },
    close: () => setReviewing(undefined),
    restoring,
    goBack: to => { if (to && !sameVersion(to, now().sent?.back)) update({ sent: undefined }); setReviewing(undefined); setRestoring(to && { ...to, had: now().sent?.back }); },
    restore: (part, commit, base) => { if (writable && !now().sending && !waiting(part)) request(part, base, { commit }); },
    opened: sent?.number,
    restored: back,
    look: () => { update({ failure: undefined, sent: undefined }); reload(); },
    guard: (go, only) => {
      const lost = Object.keys(now().slots).filter(p => !only || only.includes(p));
      if (writable && lost.length) setLeaving({ parts: lost, go });
      else go();
    },
    take: (part, index) => {
      const slot = now().slots[part];
      const start = startFile(partsOf(part), part, identity);
      if (!slot || !start || now().sending) return;
      update({ failure: doubt() });
      keep(part, { ...slot, edits: takeOut(start, slot.edits, index).edits });
    },
    rebaseOn: part => {
      const slot = now().slots[part];
      const next = startFile(filesOf(parts), part, identity);
      const old = startFile(partsOf(part), part, identity);
      if (!slot || !next || !old || now().sending) return;
      const { edits, lost, sooner } = rebase(old, next, slot.edits);
      update({ failure: doubt(), news: { part, lost } });
      keep(part, { edits, base: revOf(part), file: parts?.[part]?.file, sooner, ended: slot.ended });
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
      const lost = writable ? Object.keys(baskets.get(path).slots).filter(p => !stays || (programme !== null && p !== programme && p !== 'zone')) : [];
      if (!lost.length) {
        setReviewing(undefined);
        setRestoring(undefined);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setLeaving({ parts: lost, go: () => a.click() });
    };
    document.addEventListener('click', look, true);
    return () => document.removeEventListener('click', look, true);
  }, [here, path, writable]);

  // what it asked about was sent meanwhile
  const asksNothing = !!leaving && !sending && !leaving.parts.some(p => slots[p]);
  useEffect(() => { if (asksNothing) setLeaving(undefined); }, [asksNothing]);

  const discard = () => {
    if (now().sending) return;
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
          <Button variant="contained" sx={OFF} color="error" disabled={!!sending} onClick={discard}>{t('mbf.b.go')}</Button>
        </DialogActions>
      </Dialog>
    </Ctx.Provider>
  );
};
/** Keeps the edits that are not sent yet of a mailbox. Around its pages, so they are there in every tab. */
export const BasketProvider = (props: Props) => <Provider key={props.path} {...props} />;

export const PullLink = ({ pull }: { pull: { number: number; url: string } }) => {
  const { t } = useI18n();
  return <Link to={pull.url} style={{ color: 'inherit', textDecoration: 'underline' }}>{t('mbf.b.see', { n: pull.number })}</Link>;
};

const useEditName = () => {
  const { t } = useI18n();
  return (e: Edit) => { const { key, vars } = editName(e); return t(`mbf.d.${key}`, vars); };
};

/** Why a return to a version was not opened. preview: it is only what was asked before. */
export const RestoreWhy = ({ failure, preview }: { failure: Failure; preview?: boolean }) => {
  const { t } = useI18n();
  const { code, said, later, problems } = failure;
  const unknown = preview ? t('mbf.v.unknownWhy') : t('mbf.r.networkWhy');
  return (
    <>
      <span>{choose([[!!code, t(`mbf.v.x.${code}`)], [!!later, t('mbf.r.later')]], said ?? unknown)}</span>
      {problems.length > 0 && <Problems list={problems} />}
    </>
  );
};
/** One that ended when its page was not open any more. */
const NotRestored = ({ failure }: { failure: Failure }) => {
  const { t } = useI18n();
  const { look } = useInside();
  return (
    <Say tone="neg" stops title={<>{t('mbf.v.of', { commit: failure.commit!.slice(0, 7), file: fileNames([failure.part]) })}: {t(failure.said === undefined ? 'mbf.r.network' : 'mbf.r.failed')}</>}>
      <RestoreWhy failure={failure} />
      <Button size="small" variant="outlined" onClick={look}>{t('mbf.b.understood')}</Button>
    </Say>
  );
};

/** "2 edits of sirtap not sent yet", and the pull request that was just opened. For every page of the mailbox. */
export const BasketBar = () => {
  const { t } = useI18n();
  const { writable, slots, reviewing, sending, sent, news, seen, review, guard, failure, restoring } = useInside();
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
      {failure?.commit && !(restoring?.part === failure.part && restoring.commit === failure.commit) && <NotRestored failure={failure} />}
      {parts.map(part => (
        <Box key={part} role="region" aria-label={`${t('mbf.b.name')}: ${part}`}>
          <Say tone="warn">
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', width: '100%' }}>
              <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
                <Box component="b" sx={{ fontWeight: 600 }}><Count part={part} n={slots[part].edits.length} /></Box> {t(`mbf.b.until${slots[part].ended ? `.${slots[part].ended}` : ''}`)}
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
  return failure?.part === part && !failure.commit ? <Failed failure={failure} /> : null;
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
  const stopped = !!sending || !readable || (!!early && agreed !== early) || b.moved(part) || !!b.waiting(part) || !!review.problems.length || !review.changes;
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
                      <Button size="small" variant="contained" sx={OFF} disabled={!!sending} onClick={() => out(i, true)}>{t('mbf.r.outYes')}</Button>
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
            {readable && review.still && <Say tone="warn">{t('mbf.c.sizeStill', { most: review.still })}</Say>}
            {readable && !review.problems.length && !review.changes && <Say tone="warn" stops>{t('mbf.r.nothing')}</Say>}
            {early && (
              <Say tone="warn">
                <FormControlLabel control={<Checkbox size="small" color="default" checked={agreed === early} onChange={e => setAgreed(e.target.checked ? early : '')} sx={{ color: 'inherit' }} />} label={t('mbf.ok.sooner', { channel: early })} />
              </Say>
            )}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              <Button variant="contained" sx={OFF} disabled={stopped} onClick={() => b.send(part)}>{t(sending === part ? 'mbf.r.sending' : 'mbf.ask')}</Button>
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
