import { clusterFrameUrl, embedParams } from './embed';

describe('a console framed by another', () => {
  it('opens on the cluster, with the language and the mode of the outer console', () => {
    expect(clusterFrameUrl('https://b.x', 'es', 'dark')).toBe('https://b.x/console/cluster?embed=1&rq-lang=es&rq-theme=dark');
  });
  it('reads them back, and only the values it knows', () => {
    expect(embedParams('?embed=1&rq-lang=es&rq-theme=dark')).toEqual({ embedded: true, lang: 'es', mode: 'dark' });
    expect(embedParams('?embed=1&rq-lang=fr&rq-theme=blue')).toEqual({ embedded: true, lang: undefined, mode: undefined });
  });
  it('ignores language and mode outside a frame', () => {
    expect(embedParams('?rq-lang=es&rq-theme=dark')).toEqual({ embedded: false, lang: undefined, mode: undefined });
  });
});
