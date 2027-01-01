import answers from './mailboxAnswers.json';
import type { MailboxesAnswer } from './mailbox';

/** What the router of the backend answered to each request (the note of mailboxAnswers.json says how it was made). */
export type AnswerName = Exclude<keyof typeof answers, 'note' | 'sentPull' | 'brokenPull' | 'brokenFile'>;
export const answerOf = (name: AnswerName) => JSON.parse(JSON.stringify(answers[name])) as { status: number; body: Record<string, any> };
export const listOf = (name: AnswerName) => answerOf(name).body as MailboxesAnswer;
