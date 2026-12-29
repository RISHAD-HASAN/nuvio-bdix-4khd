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

test('Discovery Flix picks the film from the right year', async () => {
  const base = 'https://movies.discoveryftp.net';
  const card = (id, year) => `<a href="/m/view/${id}"><div>Dune</div><div>  Year : ${year} <br> Category:English</div></a>`;
  const found = await streams('dflix', {
    tmdb: { title: 'Dune', release_date: '2021-09-15' },
    [`POST ${base}/search term=Dune&types=m`]: card(1, 2000) + card(2, 2021),
    [`GET ${base}/m/view/2`]: '<a href="http://cdn/Dune.2021.1080p.mkv">x</a>'
  }, '438631', 'movie');
  assert.deepEqual(found.map(s => s.url), ['http://cdn/Dune.2021.1080p.mkv']);
});

test('Discovery Flix tells two shows with one name apart', async () => {
  const base = 'https://movies.discoveryftp.net';
  const card = (id, air) => `<a href="/s/view/${id}"><div>ONE PIECE</div><div> Air : ${air} <br> Gen : Action</div></a>`;
  const found = await streams('dflix', {
    tmdb: { name: 'One Piece', first_air_date: '2023-08-31' },
    [`POST ${base}/search term=One%20Piece&types=s`]: card(1, '1999-10-20') + card(2, '2023-08-31'),
    [`GET ${base}/s/view/2`]: '<a href="http://cdn/live.S01E01.mkv">x</a>'
  }, '111110', 'tv', 1, 1);
  assert.deepEqual(found.map(s => s.url), ['http://cdn/live.S01E01.mkv']);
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
