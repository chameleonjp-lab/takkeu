import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([
  ['https://chameleonjp.com', 'https://chameleonjp.com'],
  ['https://chameleonjp-lab.github.io', 'https://chameleonjp-lab.github.io'],
  ['https://chameleonjp.com.example', 'https://chameleonjp-lab.github.io'],
  ['http://chameleonjp.com', 'https://chameleonjp-lab.github.io'],
])('home, result and ranking URLs on %s use the official site only', async (origin, expected) => {
  vi.stubGlobal('location', { origin, href: origin + '/takkeu/?private=1#notpublic' });
  const { homeShareUrl, scoreShareUrl, RANKING_CONFIG } = await import('../../src/ranking/config');
  const url = expected + '/takkeu/';
  expect(new URL(homeShareUrl(1)).searchParams.get('url')).toBe(url);
  for (const share of [scoreShareUrl(4), scoreShareUrl(3500, true, 3)]) {
    const text = new URL(share!).searchParams.get('text')!;
    expect(text.match(/https?:\/\/\S+/gu)).toEqual([url]);
  }
  expect(RANKING_CONFIG.rankingUrl).toBe(expected + '/chameleonjp_lab/ranking.html?game=takkeu');
});
