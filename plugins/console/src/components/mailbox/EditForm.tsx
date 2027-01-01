import type { Edit, Identity, Parts } from '@internal/backstage-plugin-mailbox-common';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Checked, checkForm, type Field, type FormInput, type FormKind, formOf, isPrivate, mbOf, startFile, type Target, type Values } from '../../mailboxForms';
import { MONO } from '../../theme/consoleTheme';
import { choose, Section } from '../ui';
import { Checks, filePath, Lines, Problems, PullTitle, Say, TwoColumns, useFocusHere, useProblemText, OFF } from './formParts';

type Props = {
  /** the files of git (useBasket().partsOf(part)) and the edits of this part that are in the basket */
  parts: Parts; part: string; edits: Edit[];
  kind: FormKind; target?: Target;
  /** allowed && writable of the backend: who may only read never sees a form, however the page was opened */
  writable: boolean;
  /** which mailbox it is, for one that has no file yet */
  identity?: Omit<Identity, 'part'>;
  /** useBasket().unread: the parts whose file in git cannot be read */
  unread?: string[];
  /** useBasket().known: false while git does not answer. What was typed is kept until it does */
  known: boolean;
  /** something is being sent (useBasket().sending): nothing can be added until it ends */
  busy?: boolean;
  /** of the users of this part, as the backend gives them */
  fingerprints?: Record<string, string[]>;
  /** open the pull request, or review it when the basket has something */
  onAsk: (edit: Edit) => void; onAdd: (edit: Edit) => void; onCancel: () => void;
};

const MODE = { gb: 'decimal', whole: 'numeric' } as const;
type InputProps = { field: Field; vars: Record<string, string | number>; value: string; errors: string[]; refused: boolean; onChange: (text: string) => void; onLeave: () => void };
/** One field, with its help, or what is wrong with it. */
const Input = ({ field, vars, value, errors, refused, onChange, onLeave }: InputProps) => {
  const { t } = useI18n();
  const mb = field.type === 'gb' ? mbOf(value) : NaN;
  const help = [field.help && t(`mbf.h.${field.help}`, { ...vars, ...field.vars }), mb > 0 && t('mbf.inFile', { mb })].filter(Boolean).join('. ');
  const wrong = refused ? t('mbf.private') : errors.join('. ');
  const long = field.type === 'key' || field.type === 'block';
  return (
    <TextField
      size="small"
      fullWidth
      select={field.type === 'choice'}
      multiline={field.type === 'block'}
      minRows={field.type === 'block' ? 8 : undefined}
      maxRows={field.type === 'block' ? 16 : undefined}
      label={t(`mbf.f.${field.label}`, { ...vars, ...field.vars })}
      value={value}
      onChange={e => onChange(e.target.value)}
      onBlur={onLeave}
      error={!!wrong}
      helperText={wrong || help || undefined}
      SelectProps={{ native: true }}
      InputLabelProps={field.type === 'choice' ? { shrink: true } : undefined}
      // a browser that checks the spelling may send the text away
      inputProps={{ autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, 'aria-required': !field.optional, inputMode: MODE[field.type as keyof typeof MODE], style: long ? { fontFamily: MONO, fontSize: 13 } : undefined }}
      FormHelperTextProps={{ role: refused ? 'alert' : undefined, sx: { overflowWrap: 'anywhere' } }}
    >
      {field.options?.map(o => (
        <option key={o.value} value={o.value}>
          {o.label ? t(o.label) : o.text}
        </option>
      ))}
    </TextField>
  );
};

/** What comes out of the form: the pull request, the checks, and the buttons. */
const Outcome = ({ checked, old, path, accepted, more, alone, wait, onAdd, onCancel }: { checked: Checked; /** what is wrong since before in fields that nobody touched */ old: string[]; path: string; accepted: boolean; more: boolean; alone: boolean; /** why it cannot be sent at this moment */ wait?: string; onAdd: () => void; onCancel: () => void }) => {
  const { t } = useI18n();
  const { title, marks, lines, checks, canAdd, canAsk, general } = checked;
  const good = more ? canAdd : canAsk;
  const stops = general.length > 0 || old.length > 0;
  const next = choose<string>([[!!wait, wait!], [!lines.length, 'mbf.nothing'], [!good && stops, 'mbf.why'], [!good, 'mbf.correct'], [!accepted, 'mbf.accept']], 'mbf.approve');
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
      <Section title={t(more ? 'mbf.this' : 'mbf.says')}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.25 }}>
          <PullTitle title={title} marks={marks} path={path} />
          <Lines lines={lines} />
        </Box>
      </Section>
      <Section title={t('mbf.checks')}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.25 }}>
          <Checks list={checks} />
          {stops && (
            <Say tone="neg" stops title={t('mbf.stops')}>
              {general.length > 0 && <Problems list={general} />}
              {old.length > 0 && <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{old.map(x => <li key={x}>{x}</li>)}</Box>}
              {canAdd && !alone && <span>{t('mbf.stops.add')}</span>}
            </Say>
          )}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Button type="submit" variant="contained" sx={OFF} disabled={!good || !accepted || !!wait}>
              {t(more ? 'mbf.askMore' : 'mbf.ask')}
            </Button>
            {!alone && (
              <Button variant="outlined" disabled={!canAdd || !accepted || !!wait} onClick={onAdd}>
                {t('mbf.add')}
              </Button>
            )}
            <Button variant="outlined" onClick={onCancel}>
              {t('mbf.cancel')}
            </Button>
          </Box>
          <Typography variant="caption" color="text.secondary" aria-live="polite">
            {t(next)}
          </Typography>
        </Box>
      </Section>
    </Box>
  );
};

/** What a person did in the form. It is kept apart from it, so that it is still there when git answers again. */
type Kept = { typed: Values; left: Record<string, boolean>; refused: Record<string, boolean>; /** the change that was accepted: another one has to be accepted again */ accepted: string };
const NOTHING: Kept = { typed: {}, left: {}, refused: {}, accepted: '' };

const Form = ({ parts, part, edits, kind, target, identity, unread, fingerprints, known, busy, onAsk, onAdd, onCancel, kept, keep }: Props & { kept: Kept; keep: (change: (k: Kept) => Kept) => void }) => {
  const { t } = useI18n();
  const problem = useProblemText();
  const here = useFocusHere();
  const { typed, left, refused, accepted } = kept;

  const input: FormInput = { kind, parts, part, edits, target, identity, unread, fingerprints };
  const { variant, vars, fields, gone } = formOf(input);
  const checked = checkForm(input, typed);
  const title = t(`mbf.t.${kind === 'member.set' && target?.user ? 'member.change' : variant}`, vars);
  const frame = (children: ReactNode) => (
    <Box ref={here} tabIndex={-1} role="region" aria-label={title} sx={{ outline: 'none', minWidth: 0 }}>
      {children}
    </Box>
  );
  if (gone || !checked) {
    return frame(
      <Section title={title}>
        <Box sx={{ display: 'grid', gap: 1.5, justifyItems: 'start' }}>
          <Say tone="warn" stops title={t('mbf.gone')}>
            {gone && <span>{problem(gone)}</span>}
          </Say>
          <Button variant="outlined" onClick={onCancel}>
            {t('mbf.cancel')}
          </Button>
        </Box>
      </Section>,
    );
  }

  const change = (id: string, text: string) => {
    // a private key is not kept, not even here
    const no = isPrivate(text);
    keep(k => ({ ...k, refused: { ...k.refused, [id]: no }, typed: { ...k.typed, [id]: no ? '' : text } }));
  };
  const errors = (f: Field) => [
    ...(typed[f.id] === undefined ? [] : (checked.byField[f.id] ?? []).map(problem)),
    ...(checked.blank.includes(f.id) && (left[f.id] || typed[f.id] !== undefined) ? [t('mbf.blank')] : []),
  ].filter((x, i, all) => all.indexOf(x) === i);
  const old = fields.filter(f => typed[f.id] === undefined).flatMap(f => (checked.byField[f.id] ?? []).map(p => `${t(`mbf.f.${f.label}`, { ...vars, ...f.vars })}: ${problem(p)}`));
  const wait = choose<string | undefined>([[!known, 'mbf.heldWhy'], [busy, 'mbf.wait']], undefined);
  const alone = part === 'zone';
  const more = !alone && edits.length > 0;
  const mark = JSON.stringify(checked.edit);
  const yes = !checked.confirm || accepted === mark;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!wait && yes && (more ? checked.canAdd : checked.canAsk)) onAsk(checked.edit);
  };
  const { zone, program } = startFile(parts, part, identity)!;
  return frame(
    <form onSubmit={submit} noValidate>
      <TwoColumns>
        <Section title={title}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
            <Typography color="text.secondary">{t(`mbf.i.${variant}`, vars)}</Typography>
            {!known && <Say tone="warn" stops title={t('mbf.held')}>{t('mbf.heldWhy')}</Say>}
            {fields.map(f => (
              <Input key={f.id} field={f} vars={vars} value={typed[f.id] ?? f.start} errors={errors(f)} refused={!!refused[f.id]} onChange={text => change(f.id, text)} onLeave={() => keep(k => ({ ...k, left: { ...k.left, [f.id]: true } }))} />
            ))}
            {fields.some(f => f.type === 'gb') && (
              <Typography variant="caption" color="text.secondary">
                {t(kind === 'archive.set' ? 'mbf.gb.outbox' : 'mbf.gb')}
              </Typography>
            )}
            <Say tone={checked.confirm ? 'warn' : 'info'}>
              <span>{t(`mbf.e.${variant}`, vars)}</span>
              {checked.confirm && <FormControlLabel control={<Checkbox size="small" color="default" checked={accepted === mark} onChange={e => keep(k => ({ ...k, accepted: e.target.checked ? mark : '' }))} sx={{ color: 'inherit' }} />} label={t(`mbf.ok.${checked.confirm}`, vars)} />}
            </Say>
          </Box>
        </Section>
        <Outcome checked={checked} old={old} wait={wait} path={filePath(zone, program, part)} accepted={yes} more={more} alone={alone} onAdd={() => onAdd(checked.edit)} onCancel={onCancel} />
      </TwoColumns>
    </form>,
  );
};

const NoGit = ({ onCancel }: { onCancel: () => void }) => {
  const { t } = useI18n();
  const here = useFocusHere();
  return (
    <Box ref={here} tabIndex={-1} role="region" aria-label={t('mbf.held')} sx={{ outline: 'none', display: 'grid', gap: 1.5, justifyItems: 'start' }}>
      <Say tone="warn" stops title={t('mbf.held')}>{t('mbf.heldNew')}</Say>
      <Button variant="outlined" onClick={onCancel}>{t('mbf.cancel')}</Button>
    </Box>
  );
};

/** Git is read every minute. While it does not answer, the form stays over the last files, and nothing can be sent. */
const Keeper = (props: Props) => {
  const { known, writable } = props;
  const [kept, keep] = useState<Kept>(NOTHING);
  const last = useRef<Props>();
  if (known && writable) last.current = props;
  // a reader never had one; who had one and does not know now if it may still write, keeps it
  if (!writable && (known || !last.current)) return null;
  if (!last.current) return <NoGit onCancel={props.onCancel} />;
  return <Form {...last.current} known={known} busy={props.busy} onCancel={props.onCancel} kept={kept} keep={keep} />;
};

/** One change of a mailbox: its fields, its checks and what the pull request will say. Nothing for who may only read. */
export const EditForm = (props: Props) => <Keeper key={JSON.stringify([props.part, props.kind, props.target])} {...props} />;
