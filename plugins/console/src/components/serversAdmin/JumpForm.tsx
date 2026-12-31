import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useEffect, useState } from 'react';
import { jumpChangePull } from '../../clusterServersAdmin';
import { useI18n } from '../../i18n';
import { useClusterPost } from '../../post';
import { JUMP_MAX_CIDRS, JUMP_MAX_OPERATORS, jumpLists } from '../../servers';
import type { ClusterServer, ConsolePull, ServerFile } from '../../zone';
import { ResultNote, useChange } from '../Requests';
import { Id } from '../ui';

/** was: the key the file has (none: a new operator, or a server without a file); typing: its key is being written. */
type Op = { id: number; name: string; key: string; was?: string; fingerprint?: string; typing: boolean };
type Form = { base: string; cidrs: string[]; ops: Op[]; next: number };

/** The form as git has the server now; without a file, as the host has it, with the keys to be written. */
function formOf(file: ServerFile | undefined, server: ClusterServer): Form {
  const ops = file
    ? (file.operators ?? []).map((o, id) => ({ id, name: o.name, key: o.ssh_key, was: o.ssh_key, fingerprint: o.fingerprint, typing: false }))
    : (server.operatorKeys ?? []).map((o, id) => ({ id, name: o.name, key: '', fingerprint: o.fingerprint, typing: true }));
  return { base: file?.rev ?? '', cidrs: [...((file ? file.admin_cidrs : server.adminCidrs) ?? [])], ops, next: ops.length };
}

type Props = { zone: string; program: string; file?: ServerFile; server: ClusterServer; pulls: ConsolePull[]; onDone: () => void };

/**
 * Who logs in to a jump server and from which networks: one form, one pull request. A server made by hand has no
 * file in git: taking it over writes it as the server is now, and only the public keys are asked.
 */
export const JumpForm = ({ zone, program, file, server, pulls, onDone }: Props) => {
  const { t } = useI18n();
  const post = useClusterPost();
  const { note, busy, run } = useChange(onDone);
  const [form, setForm] = useState<Form>(() => formOf(file, server));
  const [sent, setSent] = useState(false);
  const take = !file;
  const moved = form.base !== (file?.rev ?? '');
  // its own change was accepted: the form starts again from what git has now, with no alarm
  useEffect(() => {
    if (!sent || !moved) return;
    setForm(formOf(file, server));
    setSent(false);
  }, [sent, moved, file, server]);
  // the note of a change that was accepted is no longer true
  const said = note && (sent || !note.ok) ? note : undefined;
  const waiting = jumpChangePull(pulls, zone, program);
  if (waiting) {
    return (
      <Box sx={{ display: 'grid', gap: 0.5 }}>
        <ResultNote note={said} />
        <Typography sx={{ fontWeight: 500 }}>{t('sad.form.waiting')}</Typography>
        <Typography color="text.secondary">
          {t('sad.form.waitingWhy')} <Link to={waiting.url}>{t('sad.seePull', { n: waiting.number })}</Link>
        </Typography>
      </Box>
    );
  }
  if (take && !server.operatorKeys) return <Typography color="text.secondary">{t('sad.take.older')}</Typography>;

  const lists = jumpLists(form.cidrs, form.ops);
  const before = { cidrs: file?.admin_cidrs ?? [], ops: file?.operators ?? [] };
  const says = (key: string, what: string) => t(`sad.form.${key}`, { what });
  const gone = before.ops.filter(o => !lists.ops.some(x => x.name === o.name));
  const netGone = before.cidrs.some(c => !lists.adminCidrs.includes(c));
  const changes = take
    ? []
    : [
        ...lists.adminCidrs.filter(c => !before.cidrs.includes(c)).map(c => says('add', c)),
        ...before.cidrs.filter(c => !lists.adminCidrs.includes(c)).map(c => says('del', c)),
        ...lists.ops.filter(o => o.name && !before.ops.some(x => x.name === o.name)).map(o => says('add', o.name)),
        ...gone.map(o => says('del', o.name)),
        ...lists.ops.filter(o => o.ssh_key && before.ops.some(x => x.name === o.name && x.ssh_key !== o.ssh_key)).map(o => says('key', o.name)),
      ];
  const ready = lists.ok && !moved && (take || changes.length > 0);
  const setOp = (id: number, more: Partial<Op>) => setForm(f => ({ ...f, ops: f.ops.map(o => (o.id === id ? { ...o, ...more } : o)) }));
  const send = async () => {
    const ok = await run(
      () => post('/infra/servers/jump', { zone, program, admin_cidrs: JSON.stringify(lists.adminCidrs), operators: JSON.stringify(lists.ops), base: form.base }),
      a => t('sad.form.sent', { n: a.pull?.number ?? '' }),
    );
    if (ok) setSent(true);
  };
  const lastNet = lists.adminCidrs.length <= 1;
  const lastOp = lists.ops.length <= 1;

  return (
    <Box component="form" onSubmit={e => { e.preventDefault(); send(); }} sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
      <Box>
        <Typography variant="h6" component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
          {t(take ? 'sad.take.title' : 'sad.form.title')}
        </Typography>
        {take && <Typography color="text.secondary">{t('sad.take.why')}</Typography>}
      </Box>
      {take && <Id>{form.cidrs.join(' · ')}</Id>}
      {!take && (
        <Box sx={{ display: 'grid', gap: 1.75 }}>
          {form.cidrs.map((c, i) => {
            const why = lists.cidrs[i];
            const only = lastNet && !!c.trim();
            return (
              <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'start' }}>
                <TextField
                  size="small"
                  label={t('srv.jump.cidr.label', { n: i + 1 })}
                  value={c}
                  onChange={e => setForm(f => ({ ...f, cidrs: f.cidrs.map((x, j) => (j === i ? e.target.value : x)) }))}
                  error={!!why}
                  helperText={why ? t(why.key, why.vars) : undefined}
                  sx={{ flex: '0 1 320px' }}
                />
                <Button size="small" disabled={only} aria-label={t('sad.form.remove', { name: c.trim() || `${i + 1}` })} onClick={() => setForm(f => ({ ...f, cidrs: f.cidrs.filter((_, j) => j !== i) }))} sx={{ mt: 0.5 }}>
                  {t('srv.jump.remove')}
                </Button>
              </Box>
            );
          })}
          {lastNet && <Typography variant="caption" color="text.secondary">{t('sad.form.lastNet')}</Typography>}
          <Box>
            <Button size="small" variant="outlined" disabled={form.cidrs.length >= JUMP_MAX_CIDRS} onClick={() => setForm(f => ({ ...f, cidrs: [...f.cidrs, ''] }))}>
              {t('srv.jump.addCidr')}
            </Button>
          </Box>
        </Box>
      )}
      <Box sx={{ display: 'grid', gap: 1.5 }}>
        {form.ops.map((o, i) => {
          const why = lists.operators[i] ?? {};
          const known = take || o.was !== undefined;
          const name = o.name.trim();
          return (
            <Box key={o.id} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '180px minmax(0, 1fr) auto' }, alignItems: 'start' }}>
              {known ? (
                <Box sx={{ fontWeight: 500, pt: 0.75 }}>{o.name}</Box>
              ) : (
                <TextField size="small" label={t('sad.form.newOp')} value={o.name} onChange={e => setOp(o.id, { name: e.target.value })} error={!!why.name && !!name} helperText={why.name && name ? t(why.name.key, why.name.vars) : undefined} />
              )}
              {o.typing ? (
                <TextField
                  size="small"
                  label={t(o.was === undefined ? 'sad.form.keyOf' : 'sad.form.newKey', { name: name || '…' })}
                  value={o.key}
                  onChange={e => setOp(o.id, { key: e.target.value })}
                  placeholder="ssh-ed25519 AAAA… name@laptop"
                  error={!!why.key && !!o.key.trim()}
                  helperText={why.key && o.key.trim() ? t(why.key.key, why.key.vars) : take && t('sad.form.expected', { fp: o.fingerprint || t('sad.noKey') })}
                  FormHelperTextProps={{ sx: { overflowWrap: 'anywhere' } }}
                  fullWidth
                />
              ) : (
                <Box sx={{ pt: 0.75, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Id>{o.fingerprint || t('sad.noKey')}</Id>
                </Box>
              )}
              {!take && (
                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.25 }}>
                  {o.was !== undefined && (
                    <Button size="small" aria-label={t(o.typing ? 'sad.form.keep' : 'sad.form.replace', { name: o.name })} onClick={() => setOp(o.id, o.typing ? { typing: false, key: o.was } : { typing: true, key: '' })}>
                      {t(o.typing ? 'sad.form.keepShort' : 'sad.form.replaceShort')}
                    </Button>
                  )}
                  <Button size="small" disabled={lastOp && !!name} aria-label={t('sad.form.remove', { name: name || t('sad.form.newOp') })} onClick={() => setForm(f => ({ ...f, ops: f.ops.filter(x => x.id !== o.id) }))}>
                    {t('srv.jump.remove')}
                  </Button>
                </Box>
              )}
            </Box>
          );
        })}
        {!take && lastOp && <Typography variant="caption" color="text.secondary">{t('sad.form.lastOp')}</Typography>}
        {!take && (
          <Box>
            <Button size="small" variant="outlined" disabled={form.ops.length >= JUMP_MAX_OPERATORS} onClick={() => setForm(f => ({ ...f, ops: [...f.ops, { id: f.next, name: '', key: '', typing: true }], next: f.next + 1 }))}>
              {t('srv.jump.addOperator')}
            </Button>
          </Box>
        )}
      </Box>
      {!take && (
        <Box aria-live="polite">
          <Typography sx={{ fontWeight: 500 }}>{t('sad.form.changes')}</Typography>
          {changes.length ? (
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {changes.map(c => (
                <li key={c}>{c}</li>
              ))}
            </Box>
          ) : (
            <Typography color="text.secondary">{t('sad.form.nothing')}</Typography>
          )}
          {netGone && <Typography color="text.secondary">{t('sad.form.netGone')}</Typography>}
          {gone.length > 0 && <Typography color="text.secondary">{t('sad.form.sessions')}</Typography>}
        </Box>
      )}
      {moved && !sent && (
        <Box role="alert" sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography color="error">{t('sad.form.moved')}</Typography>
          <Button size="small" variant="outlined" onClick={() => setForm(formOf(file, server))}>
            {t('sad.form.again')}
          </Button>
        </Box>
      )}
      <ResultNote note={said} />
      <Box>
        <Button type="submit" variant="contained" disabled={!ready || busy}>
          {t('sad.form.send')}
        </Button>
      </Box>
    </Box>
  );
};
