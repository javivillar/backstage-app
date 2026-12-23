import type { Layer } from '../../layers';
import { consoleColours } from '../../theme/consoleTheme';

/** The icon of the browser tab in the colour of the console. Returns what puts the icons of the portal back. */
export function setFavicon(layer: Layer): () => void {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')].filter(l => !l.dataset.rqConsole);
  const kept = links.map(l => l.rel);
  links.forEach(l => { l.rel = 'x-icon-of-the-portal'; });
  const own = document.createElement('link');
  own.rel = 'icon';
  own.type = 'image/svg+xml';
  own.dataset.rqConsole = layer;
  const at = { portal: 9, cluster: 15, infra: 21 };
  const plates = (Object.keys(at) as Layer[]).map(l => `<path d="M6 ${at[l]}l10-5 10 5-10 5z" fill="#fff" fill-opacity="${l === layer ? 1 : 0.35}"/>`).reverse().join('');
  own.href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${consoleColours(layer, 'light').bar}"/>${plates}</svg>`)}`;
  document.head.appendChild(own);
  return () => {
    own.remove();
    links.forEach((l, i) => { l.rel = kept[i]; });
  };
}
