const test = require('node:test');
const assert = require('node:assert/strict');

// Answers fetch() from a table of "METHOD url" or "METHOD url body" keys; unknown pages are empty.
async function streams(provider, pages, ...args) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const key = [options.method || 'GET', url, options.body].filter(Boolean).join(' ');
    const body = url.includes('api.themoviedb.org') ? pages.tmdb : pages[key] || '';
    return { ok: true, text: async () => typeof body === 'string' ? body : JSON.stringify(body), json: async () => body };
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

test('CircleFTP drops files below 1080p, keeps unlabelled ones, and leaves no long timer behind', async () => {
  const api = 'http://new.circleftp.net:5000/api', waits = [], original = globalThis.setTimeout;
  const post = (id, quality) => ({ id, type: 'singleVideo', name: 'Dune', year: '2021', quality });
  globalThis.setTimeout = (run, ms) => { waits.push(ms); return original(run, ms); };
  try {
    const found = await streams('circleftp', {
      tmdb: { title: 'Dune', release_date: '2021-09-15' },
      [`GET ${api}/posts?searchTerm=Dune&order=desc`]: { posts: [post(1, '720p'), post(2, '1080p'), post(3, 'HD')] },
      [`GET ${api}/posts/1`]: { content: 'http://cdn/low.mkv' },
      [`GET ${api}/posts/2`]: { content: 'http://cdn/good.mkv' },
      [`GET ${api}/posts/3`]: { content: 'http://cdn/unlabelled.mkv' }
    }, '438631', 'movie');
    assert.deepEqual(found.map(s => s.url), ['http://cdn/good.mkv', 'http://cdn/unlabelled.mkv']);
    assert.ok(waits.length && waits.every(ms => ms <= 250));
  } finally {
    globalThis.setTimeout = original;
  }
});

test('UHDMovies opens the right film and the right episode, 1080p and above', async () => {
  const base = 'https://uhdmovies.forum';
  const post = (name, title) => `<article class="gridlove-post"><div class="entry-image"><a href="${base}/${name}/"></a></div><h1 class="sanket">${title}</h1></article>`;
  const drive = name => ({
    [`GET https://driveseed.org/file/${name}`]: `<ul><li class="list-group-item">Name : ${name}.mkv</li><li>x</li><li>Size : 2 GB</li></ul><div class="text-center"><a href="/cloud/${name}">Cloud Download</a></div>`
  });
  const button = name => `<a class="maxbutton-1" href="https://driveseed.org/file/${name}">Download</a>`;
  const film = await streams('uhdmovies', {
    tmdb: { title: 'Dune', release_date: '2021-09-15' },
    [`GET ${base}/?s=Dune`]: post('two', 'Download Dune Part Two (2024) 2160p') + post('old', 'Download Dune (1984) 1080p') + post('dune', 'Download Dune (2021) 2160p'),
    [`GET ${base}/dune/`]: `<div class="entry-content"><p>Dune 2160p [20GB]</p><p>${button('Dune.2160p')}</p><p>Dune 720p [2GB]</p><p>${button('Dune.720p')}</p></div>`,
    ...drive('Dune.2160p'), ...drive('Dune.720p')
  }, '438631', 'movie');
  assert.deepEqual(film.map(s => [s.url, s.quality, s.size]), [['https://driveseed.org/cloud/Dune.2160p', '2160p', '2 GB']]);

  const episode = n => `<a href="https://driveseed.org/file/${n}.1080p">Episode ${n.slice(-1)}</a>`;
  const show = await streams('uhdmovies', {
    tmdb: { name: 'Dark', first_air_date: '2017-12-01' },
    [`GET ${base}/?s=Dark`]: post('s1', 'Download Dark (Season 1) 1080p') + post('s2', 'Download Dark (Season 2) 1080p'),
    [`GET ${base}/s2/`]: `<p>${episode('S2E1')} ${episode('S2E2')}</p>`,
    ...drive('S2E2.1080p')
  }, '70523', 'tv', 2, 2);
  assert.deepEqual(show.map(s => s.url), ['https://driveseed.org/cloud/S2E2.1080p']);
});

test('UHDMovies gets through the link shortener to the file', async () => {
  const base = 'https://uhdmovies.forum', short = 'https://tech.unblockedgames.example';
  const form = (action, value) => `<form id="landing" action="${action}"><input name="_wp_http2" value="${value}"></form>`;
  const found = await streams('uhdmovies', {
    tmdb: { title: 'Dune', release_date: '2021-09-15' },
    [`GET ${base}/?s=Dune`]: `<article class="latestPost"><h2 class="title"><a href="${base}/dune/">Download Dune (2021)</a></h2></article>`,
    [`GET ${base}/dune/`]: `<div class="entry-content"><p>Dune 1080p [9GB]</p><p><a class="maxbutton" href="${short}/?sid=1">Get</a></p></div>`,
    [`GET ${short}/?sid=1`]: form(`${short}/a`, 'one'),
    [`POST ${short}/a _wp_http2=one`]: form(`${short}/b`, 'two'),
    [`POST ${short}/b _wp_http2=two`]: '<script>s = "?go=tok"</script>',
    [`GET ${short}?go=tok`]: '<meta http-equiv="refresh" content="0;url=https://driveseed.org/r?x=1">',
    'GET https://driveseed.org/r?x=1': '<script>window.location.replace("/file/abc")</script>',
    'GET https://driveseed.org/file/abc': '<ul><li class="list-group-item">Name : Dune.1080p.mkv</li></ul><div class="text-center"><a href="/cloud/abc">Cloud Download</a></div>'
  }, '438631', 'movie');
  assert.deepEqual(found.map(s => s.url), ['https://driveseed.org/cloud/abc']);
});
