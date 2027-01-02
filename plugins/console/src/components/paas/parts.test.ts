import type { StageState } from '../../paas';
import { stage } from './fixture';
import { verdict } from './parts';

const t = (k: string) => k;
const known = { ...stage('inventory', 'dev'), images: ['x'] } as StageState;

describe('verdict', () => {
  it('is well only when everything is known', () => {
    expect(verdict([known], { x: true }, t)).toEqual({ tone: 'pos', text: 'paas.st.ok' });
    const cases: Array<[StageState, Record<string, boolean>]> = [
      [known, {}],
      [{ ...known, images: undefined }, { x: true }],
      [{ ...known, quota: undefined }, { x: true }],
    ];
    for (const [s, has] of cases) expect(verdict([s], has, t).text).toBe('paas.notRead');
    expect(verdict([known], { x: false }, t).tone).toBe('neg');
  });
});
