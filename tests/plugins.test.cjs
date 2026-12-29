const test = require('node:test');
const assert = require('node:assert/strict');

// Answers fetch() from a table of "METHOD url" or "METHOD url body" keys; unknown pages are empty.
async function streams(provider, pages, ...args) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const key = [options.method || 'GET', url, options.body].filter(Boolean).join(' ');
    const body = url.includes('api.themoviedb.org') ? pages.tmdb : pages[key] || '';
    return { ok: true, text: async () => body, json: async () => body };
  };
  try {
    return await require(`../providers/${provider}.js`).getStreams(...args);
  } finally {
    globalThis.fetch = original;
  }
}

test('Discovery Flix finds a show with the live search, also when a file name has an apostrophe', async () => {
  const base = 'https://movies.discoveryftp.net';
  const found = await streams('dflix', {
    tmdb: { name: 'Breaking Bad', first_air_date: '2008-01-20' },
    [`POST ${base}/search term=Breaking%20Bad&types=s`]: '<a href="/s/view/7"><div>Breaking Bad</div></a>',
    [`GET ${base}/s/view/7`]: `<a href="http://cdn/S05E12.mkv">x</a><a href="http://cdn/S05E13.To'hajiilee.mkv">x</a>`
  }, '1396', 'tv', 5, 13);
  assert.deepEqual(found.map(s => s.url), ['http://cdn/S05E13.To%27hajiilee.mkv']);
});

test('BAS PLAY opens the requested episode, not the first one listed', async () => {
  const base = 'http://10.20.30.40';
  const card = (id, name) => `<a href="view.php?id=${id}"><img alt="${name}"></a>`;
  const pages = {
    tmdb: { name: "Marvel's Daredevil", first_air_date: '2015-04-10' },
    [`GET ${base}/search.php?q=Marvel's%20Daredevil`]:
      card(1, 'Marvel&#039;s Daredevil S02E03') + card(2, 'Marvel&#039;s Daredevil Extra S01E01') + card(3, 'Marvel&#039;s Daredevil S01E01'),
    [`GET ${base}/player.php?id=3`]: '<source src="/Data/right.mkv">'
  };
  const found = await streams('basplay', pages, '61889', 'tv', 1, 1);
  assert.deepEqual(found.map(s => s.url), [`${base}/Data/right.mkv`]);
  assert.deepEqual(await streams('basplay', pages, '61889', 'tv', 1, 2), []);
});
