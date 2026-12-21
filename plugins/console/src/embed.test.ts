import { clusterFrameUrl, embedParams, readEmbed } from './embed';

describe('a console framed by another', () => {
  it('opens on the cluster, with the language and the mode of the outer console', () => {
    expect(clusterFrameUrl('https://b.x', 'es', 'dark')).toBe('https://b.x/console/cluster?embed=1&rq-lang=es&rq-theme=dark');
  });
  it('reads them back, and only the values it knows', () => {
    expect(embedParams('?embed=1&rq-lang=es&rq-theme=dark')).toEqual({ embedded: true, lang: 'es', mode: 'dark' });
    expect(embedParams('?embed=1&rq-lang=fr&rq-theme=blue')).toEqual({ embedded: true, lang: undefined, mode: undefined });
  });
  it('is remembered inside the frame only: the same tab, opened on its own later, is a whole console', () => {
    sessionStorage.clear();
    expect(readEmbed('?embed=1&rq-lang=es&rq-theme=dark', true)).toMatchObject({ embedded: true, lang: 'es' });
    expect(readEmbed('', true)).toEqual({ embedded: true, lang: 'es', mode: 'dark' });
    expect(readEmbed('', false)).toMatchObject({ embedded: false, lang: undefined });
    expect(readEmbed('', true)).toMatchObject({ embedded: false });
    // asked for by hand, without a frame: thin, but not remembered
    expect(readEmbed('?embed=1', false).embedded).toBe(true);
    expect(readEmbed('', false).embedded).toBe(false);
  });
  it('ignores language and mode outside a frame', () => {
    expect(embedParams('?rq-lang=es&rq-theme=dark')).toEqual({ embedded: false, lang: undefined, mode: undefined });
  });
});
