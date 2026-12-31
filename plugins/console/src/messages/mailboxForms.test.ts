import { PROBLEM_KEYS } from '@internal/backstage-plugin-mailbox-common';
// eslint-disable-next-line no-restricted-imports
import { readFileSync } from 'fs';
// eslint-disable-next-line no-restricted-imports
import { join } from 'path';
import { MESSAGES } from '../i18n';
import { MARKS } from '../mailboxForms';
import { MAILBOX_FORMS } from './mailboxForms';

/** The keys of one group of texts, with their group: mbf.p. */
const group = (prefix: string) => Object.keys(MAILBOX_FORMS).filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)).sort();
const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

it('has a text for every problem, and no other', () => expect(group('mbf.p.').filter(k => !k.startsWith('form.'))).toEqual([...PROBLEM_KEYS].sort()));
it('has a text for every code of a refusal', () => expect(group('mbf.x.')).toEqual(['changed', 'edit', 'noCommit', 'noMailbox', 'noProgramme', 'noSpace', 'pending', 'problems', 'request', 'same', 'tooLarge', 'unread']));
it('has the same codes for going back to a version, and a text for each mark', () => {
  expect(group('mbf.v.x.')).toEqual(group('mbf.x.'));
  expect(group('mbf.v.m.')).toEqual([...MARKS].sort());
});
it('in Spanish a file is "fichero" and the archive "archivado"', () => expect(Object.values(MAILBOX_FORMS).filter(m => /archivos?\b/i.test(m.es!))).toEqual([]));
it('is in both languages, with the same values', () => {
  for (const [key, { en, es }] of Object.entries(MAILBOX_FORMS)) {
    expect([key, !!en, !!es]).toEqual([key, true, true]);
    expect([key, holes(es!)]).toEqual([key, holes(en)]);
    expect(MESSAGES[key]).toBe(MAILBOX_FORMS[key]);
  }
});
it('has the text of one hour and of one day', () => {
  for (const key of ['channel.new', 'channel.hours', 'archive.new', 'archive.days']) {
    const { en, es } = MAILBOX_FORMS[`mbf.l.${key}.one`] ?? {};
    // the names of the values do not count
    const words = [en, es].map(x => x?.replace(/\{\w+\}/g, ''));
    expect([key, ...words]).toEqual([key, expect.stringMatching(/ (hour|day)\b/), expect.stringMatching(/ (hora|día)(?!\p{L})/u)]);
  }
});
it('has every text that the forms name', () => {
  const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
  const all = ['mailboxForms.ts', 'components/mailbox/EditForm.tsx', 'components/mailbox/Basket.tsx', 'components/mailbox/Connect.tsx', 'components/mailbox/Changes.tsx', 'components/mailbox/formParts.tsx'].map(read).join('\n');
  const named = [...all.matchAll(/'(mbf\.[\w.]*\w)'/g)].map(m => m[1]);
  expect(named.length).toBeGreaterThan(40);
  expect(named.filter(k => !MAILBOX_FORMS[k])).toEqual([]);
  const forms = [...all.matchAll(/(label|help): '([a-zA-Z_]+)'/g)].map(([, kind, name]) => `mbf.${kind === 'label' ? 'f' : 'h'}.${name}`);
  expect(forms.filter(k => !MAILBOX_FORMS[k])).toEqual([]);
});
