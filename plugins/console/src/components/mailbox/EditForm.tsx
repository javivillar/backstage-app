import type { Edit, Identity, Parts } from '@internal/backstage-plugin-mailbox-common';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Checked, checkForm, type Field, type FormInput, type FormKind, formOf, isPrivate, mbOf, startFile, type Target, type Values } from '../../mailboxForms';
import { MONO } from '../../theme/consoleTheme';
import { choose, Section } from '../ui';
import { Checks, filePath, Lines, Problems, PullTitle, Say, TwoColumns, useFocusHere, useProblemText } from './formParts';

type Props = {
  /** the files of git (useBasket().partsOf(part)) and the edits of this part that are in the basket */
  parts: Parts; part: string; edits: Edit[];
  kind: FormKind; target?: Target;
  /** allowed && writable of the backend: who may only read never sees a form, however the page was opened */
  writable: boolean;
  /** which mailbox it is, for one that has no file yet */
  identity?: Omit<Identity, 'part'>;
  /** useBasket().unread(part): git has the file, or the one of the zone, and it cannot be read */
  unread?: boolean;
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
const Outcome = ({ checked, path, accepted, more, alone, onAdd, onCancel }: { checked: Checked; path: string; accepted: boolean; more: boolean; alone: boolean; onAdd: () => void; onCancel: () => void }) => {
  const { t } = useI18n();
  const { title, lines, checks, canAdd, canAsk, general } = checked;
  const good = more ? canAdd : canAsk;
  const next = choose<string>([[!lines.length, 'mbf.nothing'], [!good && !(canAdd && !alone), 'mbf.correct'], [!accepted, 'mbf.accept']], 'mbf.approve');
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
      <Section title={t('mbf.says')}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.25 }}>
          <PullTitle title={title} path={path} />
          <Lines lines={lines} />
        </Box>
      </Section>
      <Section title={t('mbf.checks')}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.25 }}>
          <Checks list={checks} />
          {general.length > 0 && (
            <Say tone="neg" stops title={t('mbf.stops')}>
              <Problems list={general} />
              {canAdd && !alone && <span>{t('mbf.stops.add')}</span>}
            </Say>
          )}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Button type="submit" variant="contained" disabled={!good || !accepted}>
              {t(more ? 'mbf.askMore' : 'mbf.ask')}
            </Button>
            {!alone && (
              <Button variant="outlined" disabled={!canAdd || !accepted} onClick={onAdd}>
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

const Form = ({ parts, part, edits, kind, target, identity, unread, fingerprints, onAsk, onAdd, onCancel }: Props) => {
  const { t } = useI18n();
  const problem = useProblemText();
  const here = useFocusHere();
  const [typed, setTyped] = useState<Values>({});
  const [left, setLeft] = useState<Record<string, boolean>>({});
  const [refused, setRefused] = useState<Record<string, boolean>>({});
  /** the change that was accepted: another one has to be accepted again */
  const [accepted, setAccepted] = useState('');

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
    setRefused(r => ({ ...r, [id]: no }));
    setTyped(v => ({ ...v, [id]: no ? '' : text }));
  };
  const errors = (f: Field) => [
    ...(typed[f.id] === undefined ? [] : (checked.byField[f.id] ?? []).map(problem)),
    ...(checked.blank.includes(f.id) && (left[f.id] || typed[f.id] !== undefined) ? [t('mbf.blank')] : []),
  ].filter((x, i, all) => all.indexOf(x) === i);
  const alone = part === 'zone';
  const more = !alone && edits.length > 0;
  const mark = JSON.stringify(checked.edit);
  const yes = !checked.confirm || accepted === mark;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (yes && (more ? checked.canAdd : checked.canAsk)) onAsk(checked.edit);
  };
  const { zone, program } = startFile(parts, part, identity)!;
  return frame(
    <form onSubmit={submit} noValidate>
      <TwoColumns>
        <Section title={title}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
            <Typography color="text.secondary">{t(`mbf.i.${variant}`, vars)}</Typography>
            {fields.map(f => (
              <Input key={f.id} field={f} vars={vars} value={typed[f.id] ?? f.start} errors={errors(f)} refused={!!refused[f.id]} onChange={text => change(f.id, text)} onLeave={() => setLeft(l => ({ ...l, [f.id]: true }))} />
            ))}
            {fields.some(f => f.type === 'gb') && (
              <Typography variant="caption" color="text.secondary">
                {t('mbf.gb')}
              </Typography>
            )}
            <Say tone={checked.confirm ? 'warn' : 'info'}>
              <span>{t(`mbf.e.${variant}`, vars)}</span>
              {checked.confirm && <FormControlLabel control={<Checkbox size="small" color="default" checked={accepted === mark} onChange={e => setAccepted(e.target.checked ? mark : '')} sx={{ color: 'inherit' }} />} label={t(`mbf.ok.${checked.confirm}`, vars)} />}
            </Say>
          </Box>
        </Section>
        <Outcome checked={checked} path={filePath(zone, program, part)} accepted={yes} more={more} alone={alone} onAdd={() => onAdd(checked.edit)} onCancel={onCancel} />
      </TwoColumns>
    </form>,
  );
};

/** One change of a mailbox: its fields, its checks and what the pull request will say. Nothing for who may only read. */
export const EditForm = (props: Props) => (props.writable ? <Form key={JSON.stringify([props.part, props.kind, props.target])} {...props} /> : null);
