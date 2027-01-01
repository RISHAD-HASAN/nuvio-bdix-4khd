// Nuvio Dual Providers 1.1.0. Edit src/ and run npm run build. See NOTICE.md.
// Only the HTTP URL features these providers need. Some Nuvio runtimes don't
// expose URL; others provide a partial version whose hostname isn't writable.
function ProviderURL(value, base) {
  let input = String(value || '').trim().replace(/ /g, '%20');
  const baseUrl = base ? new ProviderURL(String(base)) : null;
  if (/^\/\//.test(input)) {
    if (!baseUrl) throw new Error('A protocol-relative URL needs a base');
    input = baseUrl.protocol + input;
  } else if (!/^[a-z][a-z0-9+.-]*:/i.test(input)) {
    if (!baseUrl) throw new Error('A relative URL needs a base');
    if (!input) input = baseUrl.toString();
    else if (input.charAt(0) === '#') input = baseUrl.origin + baseUrl.pathname + baseUrl.search + input;
    else if (input.charAt(0) === '?') input = baseUrl.origin + baseUrl.pathname + input;
    else if (input.charAt(0) === '/') input = baseUrl.origin + input;
    else input = baseUrl.origin + baseUrl.pathname.replace(/[^/]*$/, '') + input;
  }
  const match = input.match(/^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i);
  if (!match || /[@\s\\]/.test(match[2])) throw new Error('Invalid HTTP URL');
  const authority = match[2].match(/^(\[[0-9a-f:.]+\]|[^:\[\]]+)(?::(\d+))?$/i);
  if (!authority) throw new Error('Invalid HTTP host');
  this.protocol = match[1].toLowerCase() + ':';
  this.hostname = authority[1].toLowerCase();
  this.port = authority[2] || '';
  this.username = '';
  this.password = '';
  const path = [];
  const segments = (match[3] || '/').split('/');
  for (let i = 0; i < segments.length; i++) {
    const part = segments[i];
    if (part === '.') {
      if (i === segments.length - 1) path.push('');
    } else if (part === '..') {
      if (path.length > 1) path.pop();
      if (i === segments.length - 1) path.push('');
    } else path.push(part);
  }
  this.pathname = path.join('/') || '/';
  this.search = match[4] || '';
  this.hash = match[5] || '';
}
Object.defineProperty(ProviderURL.prototype, 'host', {
  get: function() { return this.hostname + (this.port ? ':' + this.port : ''); }
});
Object.defineProperty(ProviderURL.prototype, 'origin', {
  get: function() { return this.protocol + '//' + this.host; }
});
ProviderURL.prototype.toString = function() {
  return this.origin + this.pathname + this.search + this.hash;
};

// Shared helpers. The build copies these into each provider so Nuvio
// can load a single file without importing local modules.
function providerDelay(ms) {
  // The native host handles request deadlines when timers aren't available.
  return typeof setTimeout === 'function' ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}
function providerClearTimer(timer) {
  if (timer !== undefined && typeof clearTimeout === 'function') clearTimeout(timer);
}
// Nuvio hands over results only after every timer has run out, cancelled ones
// included, so wait in short steps instead of one long timer per request.
function providerDeadline(ms, expire) {
  let left = ms, timer;
  const step = () => {
    if (left <= 0) { expire(); return; }
    const wait = Math.min(left, 250);
    left -= wait;
    timer = setTimeout(step, wait);
  };
  if (typeof setTimeout === 'function') step();
  return () => providerClearTimer(timer);
}
function providerHeaders(headers) {
  return { get: function(name) {
    if (!headers) return null;
    if (typeof headers.get === 'function') return headers.get(name);
    const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase());
    return key === undefined ? null : headers[key];
  } };
}
var providerActive = 0;
var providerQueue = [];
var providerInflight = Object.create(null);
function providerHttpUrl(value, base) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const u = base ? new ProviderURL(value, base) : new ProviderURL(value);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.toString() : null;
  } catch (_) { return null; }
}
function providerSlot(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      providerActive++;
      Promise.resolve().then(task).then(resolve, reject).then(() => {
        providerActive--;
        const next = providerQueue.shift();
        if (next) next();
      });
    };
    if (providerActive < 16) run(); else providerQueue.push(run);
  });
}
function providerFetch(url, options) {
  if (!providerHttpUrl(String(url))) return Promise.reject(new Error('Invalid HTTP URL'));
  const opts = options || {};
  function attempt(count) {
    return providerSlot(() => {
      let stop;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const requestOptions = Object.assign({}, opts);
      if (controller && !requestOptions.signal) requestOptions.signal = controller.signal;
      const timeout = new Promise((_, reject) => {
        stop = providerDeadline(opts.timeout || 15000, () => {
          if (controller) controller.abort();
          reject(new Error('Provider request timed out'));
        });
      });
      // Keep text/JSON reads within the deadline, but never buffer known media.
      const request = Promise.resolve().then(() => fetch(url, requestOptions)).then(res =>
        Promise.resolve().then(() => {
          const headers=providerHeaders(res.headers);
          const media=providerResponseIsVideo(res.url || String(url),headers);
          const head=String(opts.method || 'GET').toUpperCase()==='HEAD';
          const omit=!head && (media || /^(?:application\/octet-stream|audio\/)/i.test(headers.get('content-type') || '') || Number(headers.get('content-length'))>4194304);
          if((head || omit) && res.body && typeof res.body.cancel==='function') {
            try { Promise.resolve(res.body.cancel()).catch(()=>{}); } catch(_) {}
          }
          return (head || omit ? Promise.resolve('') : Promise.resolve(res.text())).then(body=>({
            ok:res.ok,status:res.status,statusText:res.statusText,headers,url:res.url,
            media,bodyOmitted:omit,
            text:()=>omit?Promise.reject(new Error('Refusing to read media or oversized response as text')):Promise.resolve(body),
            json:()=>omit?Promise.reject(new Error('Refusing to parse media or oversized response as JSON')):Promise.resolve().then(()=>JSON.parse(body))
          }));
        })
      );
      return Promise.race([request, timeout]).then(res => {
        stop();
        // Preserve manual redirects used by host extractors.
        if (res.ok === false && !(opts.redirect === 'manual' && res.status >= 300 && res.status < 400)) {
          const error = new Error('HTTP ' + res.status);
          error.retryable = res.status === 429 || res.status >= 500;
          throw error;
        }
        return res;
      }, err => { stop(); throw err; });
    }).catch(err => {
      // A probe with its own time limit is not worth a second wait.
      const canRetry = !opts.timeout && (!opts.method || opts.method.toUpperCase() === 'GET') &&
        err.retryable !== false && count < 1;
      if (!canRetry) throw err;
      return providerDelay(350).then(() => attempt(count + 1));
    });
  }
  return attempt(0);
}
// Hosts answer 403/404 once a file is deleted or over its quota. They refuse
// HEAD for working files too, so only a small read tells the two apart.
var providerProbes = new Map();
function providerProbe(url, headers) {
  // shortcut: some networks cannot reach this mirror, and Nuvio then holds all results back
  // for 40 seconds. Remove once Nuvio stops waiting for requests that are still open.
  if (/\.yecaj284668044\.workers\.dev\//.test(url)) return Promise.resolve({ alive: false, headers: providerHeaders(null) });
  if (!providerProbes.has(url)) providerProbes.set(url, providerFetch(url, { timeout: 6000, headers: Object.assign({}, headers, { Range: 'bytes=0-1' }) })
    .then(response => ({ alive: !/^text\/html/i.test(response.headers.get('content-type') || ''), headers: response.headers }),
      // A busy host may recover by the time of playback; an unreachable one won't.
      error => ({ alive: /^HTTP (?:429|5\d\d)$/.test(error.message), headers: providerHeaders(null) })));
  return providerProbes.get(url);
}
function providerAlive(links, headers) {
  return Promise.all(links.map(link => providerProbe(link.url, Object.assign({}, headers, link.headers))))
    .then(probes => links.filter((_, index) => probes[index].alive));
}
function providerCodec(text) {
  const t = String(text || '');
  if (/\bAV1\b/i.test(t)) return 'AV1';
  if (/\b(?:H[.\s-]?265|X265|HEVC)\b/i.test(t)) return 'H.265';
  if (/\b(?:H[.\s-]?264|X264|AVC)\b/i.test(t)) return 'H.264';
  return null;
}
function providerDetails(text, languageText) {
  const t = String(text || '');
  const languages = ['English','Hindi','Tamil','Telugu','Bengali','Malayalam','Kannada','Punjabi','Japanese','Korean','Chinese','Spanish','French','German','Arabic','Portuguese','Russian','Turkish'];
  const langs = languages.filter(l => new RegExp('\\b' + l + '\\b', 'i').test(languageText || t));
  if (!langs.length && /\bmulti(?:[. -]?audio)?\b/i.test(t)) langs.push('Multi-Audio');
  const source = /\b(?:WEB[. -]?DL|WEB[. -]?RIP|BLU[. -]?RAY|REMUX)\b/i.exec(t);
  const audio = /\b(?:DDP|E[. -]?AC[. -]?3|TRUEHD|DTS(?:[. -]?HD(?:[. -]?MA)?)?|AAC|AC3|FLAC)(?:[. -]?\d(?:\.\d)?)?/i.exec(t);
  const parts = [];
  if (source) parts.push(source[0].toUpperCase().replace(/WEB[. -]?DL/i, 'WEB-DL'));
  if (audio) parts.push(audio[0].toUpperCase());
  if (/\bATMOS\b/i.test(t)) parts.push('Atmos');
  if (langs.length) parts.push(langs.join(' / '));
  return parts.join(' | ');
}
function providerResolution(text) {
  const t = String(text || "").replace(/_/g, " ");
  const m = t.match(/\b(2160|1440|1080|720|576|480|360)p\b/i);
  return m ? Number(m[1]) : /\b4k\b/i.test(t) ? 2160 : 0;
}
// Only 1080p and above is wanted. Text without any resolution passes.
function providerTooLow(text) {
  return /\b(?:360|480|576|720)p?\b/i.test(text) && !/(?:1080|1440|2160)|\b4k\b/i.test(text);
}
function providerRank(value) {
  if (/^(?:4k|2160p)$/i.test(String(value))) return 2160;
  const m = String(value || '').match(/^(\d{3,4})p?$/i);
  return m ? parseInt(m[1], 10) : 0;
}
function providerFinalize(streams) {
  const seen = new Set();
  return (streams || []).filter(s => {
    if (!s || !providerHttpUrl(s.url) || providerTooLow(String(s.quality || '')) || /\.(?:zip|rar|7z)(?:$|[?#])/i.test(s.url)) return false;
    // Do not remove signed query parameters or collapse by resolution.
    const headers = Object.keys(s.headers || {}).sort().map(k => [k, s.headers[k]]);
    const key = JSON.stringify([s.url, headers]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(providerAddSize).sort((a,b) => providerRank(b.quality) - providerRank(a.quality));
}
function providerGetStreams(id, type, season, episode) {
  const normalizedType = type === 'series' ? 'tv' : type || 'movie';
  if (normalizedType !== 'tv' && normalizedType !== 'movie') return Promise.resolve([]);
  if (normalizedType === 'tv' && (!(Number(season) > 0) || !(Number(episode) > 0))) return Promise.resolve([]);
  const key = JSON.stringify([String(id), normalizedType, Number(season), Number(episode)]);
  if (providerInflight[key]) return providerInflight[key];
  const pending = Promise.resolve().then(() => getStreams(id, normalizedType, Number(season) || null, Number(episode) || null))
    .then(providerFinalize).catch(err => { console.log('[Dual providers] ' + err.message); return []; });
  providerInflight[key] = pending.then(value => { delete providerInflight[key]; return value; }, err => { delete providerInflight[key]; throw err; });
  // Share ongoing work only. The next request gets fresh playback links.
  return providerInflight[key];
}

function providerReleaseLabel() {
  const texts = Array.prototype.slice.call(arguments).map(value => String(value || '').replace(/_/g, ' '));
  function sourceOf(text) {
    if (/\bblu[ .-]?ray\b/i.test(text)) return 'BluRay';
    if (/\bweb[ .-]?dl\b/i.test(text)) return 'WEB-DL';
    if (/\bweb[ .-]?rip\b/i.test(text)) return 'WEBRip';
    if (/\bremux\b/i.test(text)) return 'REMUX';
    return null;
  }
  let source = null;
  for (const text of texts) { source = sourceOf(text); if (source) break; }
  if (!source) return null;
  if (source === 'REMUX' && texts.some(text => sourceOf(text) === 'BluRay')) source = 'BluRay';
  const relevant = texts.filter(text => !sourceOf(text) || sourceOf(text) === source || (source === 'BluRay' && sourceOf(text) === 'REMUX'));
  if (source === 'BluRay') {
    return relevant.some(text => /\bremux\b/i.test(text)) ? 'BluRay REMUX' : 'BluRay';
  }
  if (source !== 'WEB-DL' && source !== 'WEBRip') return source;
  // Keep source tags as written. Read the technical part of a release rather
  // than maintaining a list of OTT services or expanding ambiguous names.
  function rawTags(text) {
    const normalized = text.replace(/((?:H[ .-]?26[45]|X26[45]|HEVC|AV1))-[A-Za-z0-9][\s\S]*$/i, '$1').replace(/WEB[ .-]?DL/gi, 'WEB-DL').replace(/WEB[ .-]?RIP/gi, 'WEBRip');
    const tokens = normalized.split(/[\s.()[\]{}|,:]+/).filter(Boolean);
    const technical = token => /^(?:\d{3,4}p|4k|web-dl|webrip)$/i.test(token);
    const ignored = /^(?:WEB-DL|WEBRIP|BLURAY|REMUX|SDR|HDR|HDR10|HDR10\+|DV|DOVI|HLG|HEVC|AVC|AV1|H264|H265|X264|X265|AAC|DDP|DD|DTS|TRUEHD|FLAC|ATMOS|MULTI|DUAL|AUDIO|HQ|HD|UHD|FHD|NFHD|GBPS|MB|TB|HINDI|ENGLISH|TAMIL|TELUGU|BENGALI|JAPANESE|KOREAN|EN|HI|ALL|THE|OF|IT|S[0-9]+|E[0-9]+|S[0-9]+E[0-9]+|EPISODES|COMPLETE|PACK|MOVIE|SERIES)$/i;
    const skip = (token, i) => ignored.test(token) || /^(?:(?:DDP|DD|AAC|AC3|EAC3|DTS)\d*|\d+BIT)$/i.test(token) || (token === 'GB' && /^\d+$/.test(tokens[i - 1] || ''));
    let start = tokens.findIndex(technical);
    if (start < 0) return [];
    // Tags often precede the resolution: "MA 2160p WEB-DL".
    let first = start;
    while (first > 0 && /^[A-Z][A-Z0-9+]{1,11}$/.test(tokens[first - 1]) && !skip(tokens[first - 1], first - 1)) first--;
    const result = [];
    for (let i = first; i < tokens.length; i++) {
      const token = tokens[i];
      if (/^[A-Z][A-Z0-9+]{1,11}$/.test(token) && !skip(token, i) && result.indexOf(token) === -1) result.push(token);
      // A dash following the codec usually begins the release group. Don't
      // mistake names after it for a platform.
      if (/^(?:H[ -]?26[45]|X26[45]|HEVC|AV1)-/i.test(token)) break;
    }
    return result;
  }
  for (const text of relevant) {
    const tags = rawTags(text);
    if (tags.length) return tags.join(' / ') + ' ' + source;
  }
  return source;
}

// Validate host output using headers, not button labels or filename extensions alone.
function providerResponseIsVideo(url,headers) {
  const type=String(headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
  const disposition=headers.get('content-disposition') || '';
  if(/^video\//.test(type) || /^(?:application\/(?:vnd\.apple\.mpegurl|x-mpegurl|dash\+xml))$/.test(type))return true;
  if(/(?:text\/html|application\/json|text\/plain)/.test(type))return false;
  return /filename[^;]*\.(?:mkv|mp4|m3u8|mpd|avi|webm)/i.test(disposition) ||
    (type==='application/octet-stream' && /\.(?:mkv|mp4|m3u8|mpd|avi|webm)(?:$|[?#])/i.test(url));
}
function providerPixelUrl(value) {
  const url=providerHttpUrl(value);if(!url)return null;
  const u=new ProviderURL(url);
  if(!/^(?:www\.)?pixeldrain\.(?:com|net)$/i.test(u.hostname))return url;
  const id=u.pathname.match(/^\/(?:u|api\/file)\/([A-Za-z0-9_-]+)\/?$/);
  if(!id)return null; // Don't turn a list, info endpoint or arbitrary path into a file.
  return u.origin+'/api/file/'+id[1]+u.search;
}
function providerResolveVideo(value,referer,depth,seen,budget) {
  const url=providerPixelUrl(value);depth=depth || 0;seen=seen || new Set();budget=budget || {requests:0};
  if(!url || depth>4 || seen.has(url) || budget.requests>=12)return Promise.resolve([]);
  seen.add(url);
  const headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'};
  if(providerHttpUrl(referer))headers.Referer=referer;
  function media(response) {
    const h=response.headers,filename=(h.get('content-disposition') || '').match(/filename\s*=\s*["']?([^"';]+)["']?/i);
    return [{url:providerHttpUrl(response.url || url),headers,fileName:filename?filename[1].trim():undefined,sizeBytes:providerSizeBytes(Number(h.get('content-length')))}];
  }
  function redirect(response) {
    const location=response.headers.get('location') || response.headers.get('hx-redirect');
    return location?providerHttpUrl(location,url):null;
  }
  function request(method) {
    if(++budget.requests>12)return Promise.reject(new Error('Media resolver request limit'));
    return providerFetch(url,{method,headers,redirect:'manual'});
  }
  return request('HEAD').then(response=>{
    const target=redirect(response);
    if(target)return providerResolveVideo(target,url,depth+1,seen,budget);
    if(providerResponseIsVideo(response.url || url,response.headers))return media(response);
    return null;
  }).catch(error=>{
    if(/HTTP (?:401|404|410|429)/.test(error.message))return [];
    return null; // Some public hosts allow GET but reject HEAD.
  }).then(result=>{
    if(result!==null)return result;
    return request('GET').then(response=>{
      const target=redirect(response);
      if(target)return providerResolveVideo(target,url,depth+1,seen,budget);
      if(response.media || providerResponseIsVideo(response.url || url,response.headers))return media(response);
      if(response.bodyOmitted)return [];
      return response.text().then(html=>{
        const candidates=[],unique=new Set();
        function add(raw) {
          const link=providerHttpUrl(raw,response.url || url);
          if(link && !unique.has(link)){unique.add(link);candidates.push(link);}
        }
        const query=new ProviderURL(response.url || url).search;
        const embedded=query.match(/[?&](?:link|url)=(.*)$/i);
        if(embedded){try{add(decodeURIComponent(embedded[1]));}catch(_) {}}
        const $=require('cheerio-without-node-native').load(html);
        $('video[src],source[src]').each((_,el)=>add($(el).attr('src')));
        $('a[href]').each((_,el)=>{
          const a=$(el),href=a.attr('href') || '',text=a.text(),cls=a.attr('class') || '';
          if(a.attr('aria-hidden')==='true' || !href || href.charAt(0)==='#')return;
          if(/download|10\s*gbps|pixelserver|continue|get link/i.test(text) || /(?:btn-success|btn-primary|download-btn|dlbtn-download)/.test(cls))add(href);
        });
        const pattern=/(?:var\s+(?:url|pxl)|(?:window\.)?location(?:\.href)?)\s*=\s*["']([^"']+)["']/ig;
        let match;while((match=pattern.exec(html)))add(match[1].replace(/\\\//g,'/'));
        function next(i) {
          if(i>=Math.min(candidates.length,5))return Promise.resolve([]);
          return providerResolveVideo(candidates[i],url,depth+1,seen,budget).then(links=>links.length?links:next(i+1));
        }
        return next(0);
      });
    }).catch(error=>{console.log('[Media resolver] '+new ProviderURL(url).hostname+': '+error.message);return [];});
  });
}

// Show only known individual-file sizes; never derive size from resolution or bitrate.
function providerSizeBytes(value) {
  if(typeof value==='number')return isFinite(value) && value>0 && value<=9007199254740991?Math.round(value):0;
  const m=String(value || '').trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*(B|KIB|KB|MIB|MB|GIB|GB|TIB|TB)$/i);
  if(!m)return 0;
  const unit=m[2].toUpperCase(),power=/^T/.test(unit)?4:/^G/.test(unit)?3:/^M/.test(unit)?2:/^K/.test(unit)?1:0;
  return providerSizeBytes(Number(m[1])*Math.pow(1024,power));
}
function providerSizeLabel(bytes) {
  bytes=providerSizeBytes(bytes);if(!bytes)return '';
  const units=['B','KB','MB','GB','TB'];let i=0;
  while(bytes>=1024 && i<units.length-1){bytes/=1024;i++;}
  return String(Number(bytes.toFixed(2)))+' '+units[i];
}
function providerAddSize(stream) {
  const bytes=providerSizeBytes(stream.sizeBytes) || providerSizeBytes(stream.behaviorHints && stream.behaviorHints.videoSize) || providerSizeBytes(stream.size);
  const result=Object.assign({},stream);delete result.sizeBytes;
  if(!bytes)return result;
  const label=providerSizeLabel(bytes);
  // Put size next to the provider/resolution so it stays visible in narrow lists.
  const parts=String(result.name || '').split(' | ');
  if(parts.indexOf(label)===-1)parts.splice(1,0,label);
  result.name=parts.join(' | ');
  result.size=label;
  result.behaviorHints=Object.assign({},result.behaviorHints,{videoSize:bytes});
  return result;
}

// UHDMovies provider, ported from All-in-One-Nuvio.
var UHD_DOMAINS = 'https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json';
var UHD_FALLBACK = 'https://uhdmovies.forum';
var UHD_HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9' };

function uhdLoad(html) {
  return require('cheerio-without-node-native').load(html);
}
function uhdPage(url, headers) {
  return providerFetch(url, { headers: Object.assign({}, UHD_HEADERS, headers) }).then(response => response.text());
}
function uhdPost(url, fields, headers) {
  const body = Object.keys(fields).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(fields[key])).join('&');
  return providerFetch(url, { method: 'POST', body, headers: Object.assign({}, UHD_HEADERS, { 'Content-Type': 'application/x-www-form-urlencoded' }, headers) });
}
function uhdOrigin() {
  return providerFetch(UHD_DOMAINS, { timeout: 5000 }).then(response => response.json())
    .then(data => (providerHttpUrl(data.UHDMovies) || UHD_FALLBACK).replace(/\/+$/, ''), () => UHD_FALLBACK);
}
// The first and last season a post title names, or null.
function uhdSeasons(title) {
  const span = String(title).match(/\b(?:seasons?\s*|s)0*(\d{1,2})(?!\d)(?:\s*(?:-|–|to|&)\s*(?:seasons?\s*|s)?0*(\d{1,2}))?\b/i);
  return span ? [Number(span[1]), Number(span[2] || span[1])] : null;
}
function uhdName(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/&/g, ' and ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
// A substring match would take "Dune Part Two" for "Dune", so the name before the tags must be equal.
function uhdMatches(post, title, year, season) {
  const head = post.replace(/^\s*download\s+/i, '').split(/[([{]|\bseasons?\b|\bs\d{1,2}\b|\b\d{3,4}p\b/i)[0];
  const name = uhdName(head), wanted = uhdName(title);
  if (!wanted || (name !== wanted && name.replace(/ (?:19|20)\d\d$/, '') !== wanted)) return false;
  if (season) {
    const seasons = uhdSeasons(post);
    return !seasons || (season >= seasons[0] && season <= seasons[1]);
  }
  const found = post.match(/\(((?:19|20)\d\d)\)/);
  return !found || !year || Math.abs(found[1] - year) <= 1;
}
function uhdFind(base, titles, year, season) {
  if (!titles.length) return Promise.resolve(null);
  return uhdPage(base + '/?s=' + encodeURIComponent(titles[0])).then(html => {
    const $ = uhdLoad(html);
    let found = null;
    $('article.gridlove-post, article.latestPost').each((_, el) => {
      const post = $(el).find('h1.sanket, h2.title a').text() || $(el).find('a').attr('title') || '';
      const url = providerHttpUrl($(el).find('div.entry-image > a, h2.title a, a').first().attr('href'), base + '/');
      if (url && uhdMatches(post, titles[0], year, season)) { found = { url, title: post }; return false; }
    });
    return found || uhdFind(base, titles.slice(1), year, season);
  });
}
function uhdQuality(text) {
  const height = providerResolution(text);
  return height ? height + 'p' : /\bUHD\b/i.test(text) ? '2160p' : undefined;
}
function uhdMovieLinks($) {
  const links = [];
  $('div.entry-content > p, div.entry-content > div').each((_, el) => {
    const text = $(el).text();
    if (!/\[.*\]/.test(text) || providerTooLow(text)) return;
    const url = $(el).next().find('a.maxbutton-1, a.maxbutton').attr('href') || $(el).find('a.maxbutton-1, a.maxbutton').attr('href');
    if (url) links.push({ url, text });
  });
  return links;
}
function uhdEpisodeLinks($, post, season, episode) {
  const named = uhdSeasons(post);
  let current = named && named[0] === named[1] ? named[0] : season;
  let heading = '';
  const links = new Map();
  $('pre, p, a, h3').each((_, el) => {
    const text = $(el).text().trim();
    const marker = text.match(/(?:season\s*|\bS)0*(\d{1,2})/i);
    if (marker && text.length < 20) current = Number(marker[1]);
    if (/\b(?:2160|1080|720|480)p\b/i.test(text) && !$(el).is('a') && !$(el).find('a').length) heading = text;
    const url = $(el).is('a') ? $(el).attr('href') : $(el).find('a').attr('href');
    const number = text.match(/Episode\s*0*(\d+)/i);
    if (!url || !number || /zip/i.test(text) || current !== season || Number(number[1]) !== episode) return;
    if (!providerTooLow(heading) && !links.has(url)) links.set(url, { url, text: heading });
  });
  return Array.from(links.values());
}
// The link shortener wants its landing forms posted, then a cookie named after a token.
function uhdBypass(url) {
  const cookies = {};
  let current = url;
  const cookie = () => Object.keys(cookies).map(name => name + '=' + cookies[name]).join('; ');
  function request(target, fields) {
    current = target;
    const headers = cookie() ? { Cookie: cookie() } : {};
    const sent = fields ? uhdPost(target, fields, Object.assign({ Referer: url }, headers))
      : providerFetch(target, { headers: Object.assign({}, UHD_HEADERS, headers) });
    return sent.then(response => {
      String(response.headers.get('set-cookie') || '').split(/\n|,(?=[^;,]+=)/).forEach(item => {
        const pair = item.split(';')[0], split = pair.indexOf('=');
        if (split > 0) cookies[pair.slice(0, split).trim()] = pair.slice(split + 1).trim();
      });
      current = response.url || target;
      return response.text();
    });
  }
  const refresh = html => (String(uhdLoad(html)('meta[http-equiv="refresh"]').attr('content') || '').match(/url\s*=\s*['"]?([^'";]+)/i) || [])[1];
  let sentFields = {};
  function forms(html, step) {
    const $ = uhdLoad(html), form = $('form#landing').first(), action = form.attr('action'), fields = {};
    form.find('input[name]').each((_, el) => { fields[$(el).attr('name')] = $(el).attr('value') || ''; });
    if (step >= 5 || !action || !Object.keys(fields).length) return Promise.resolve(html);
    sentFields = fields;
    return request(providerHttpUrl(action, current), fields).then(next => forms(next, step + 1));
  }
  return request(url).then(html => forms(html, 0)).then(html => {
    const token = (html.match(/[?&]go=([^"'&\s]+)/i) || [])[1];
    if (refresh(html) || !token) return html;
    const name = decodeURIComponent(token);
    if (sentFields._wp_http2) cookies[name] = sentFields._wp_http2;
    return request(new ProviderURL(url).origin + '?go=' + encodeURIComponent(name));
  }).then(html => {
    const next = refresh(html) || (html.match(/(?:location(?:\.href)?\s*=|replace\()\s*['"]([^'"]+)['"]/i) || [])[1];
    if (!next) return null;
    return request(providerHttpUrl(next.trim(), current)).then(page => {
      const path = (page.match(/replace\(\s*['"]([^'"]+)['"]\s*\)/i) || [])[1];
      return path && path !== '/404' ? providerHttpUrl(path, current) : null;
    });
  });
}
// Driveseed and Driveleech file pages offer up to three servers.
function uhdDriveseed(url) {
  const page = url.indexOf('r?key=') === -1 ? Promise.resolve(url) : uhdPage(url).then(html => {
    const next = (html.match(/replace\("([^"]+)"\)/) || [])[1];
    return next ? providerHttpUrl(next, url) : url;
  });
  return page.then(pageUrl => uhdPage(pageUrl).then(html => {
    const $ = uhdLoad(html);
    const fileName = $('li.list-group-item').first().text().replace(/^\s*Name\s*:\s*/i, '').trim();
    const size = $('li:nth-child(3)').text().replace('Size : ', '').trim();
    return Promise.all($('div.text-center > a').get().map(el => {
      const text = $(el).text().toLowerCase(), href = providerHttpUrl($(el).attr('href'), pageUrl);
      const found = (server, link) => link ? { server, url: link, fileName, size } : null;
      if (!href) return null;
      if (text.indexOf('instant download') !== -1) {
        return providerFetch(href, { headers: UHD_HEADERS })
          .then(response => found('Instant', String(response.url || '').split('url=')[1])).catch(() => null);
      }
      if (text.indexOf('resume cloud') !== -1) {
        return uhdPage(href).then(cloud => found('Resume Cloud', providerHttpUrl(uhdLoad(cloud)('a.btn-success').first().attr('href'), href))).catch(() => null);
      }
      return text.indexOf('cloud download') !== -1 ? found('Cloud', href) : null;
    })).then(files => files.filter(Boolean));
  }));
}
function uhdVideoSeed(url) {
  const token = url.split('?url=')[1], host = new ProviderURL(url).host;
  if (!token) return Promise.resolve([]);
  return uhdPost('https://' + host + '/api', { keys: token }, { 'x-token': host, Referer: url })
    .then(response => response.text()).then(text => {
      const link = (text.match(/url":"([^"]+)"/) || [])[1];
      return link ? [{ server: 'VideoSeed', url: link.replace(/\\\//g, '/') }] : [];
    });
}
function uhdStreams(item) {
  const resolved = /unblockedgames/.test(item.url) ? uhdBypass(item.url) : Promise.resolve(item.url);
  return resolved.then(url => {
    if (!url) return [];
    if (/driveseed|driveleech/.test(url)) return uhdDriveseed(url);
    if (/video-seed/.test(url)) return uhdVideoSeed(url);
    return [{ server: 'Direct', url }];
  }).then(files => files.map(file => {
    const fileName = file.fileName || item.text, quality = uhdQuality(file.fileName || '') || uhdQuality(item.text);
    return {
      name: ['UHDMovies - ' + file.server + (quality ? ' ' + quality : ''), providerReleaseLabel(fileName), providerCodec(fileName)].filter(Boolean).join(' | '),
      title: [fileName, providerDetails(fileName)].filter(Boolean).join('\n'),
      url: file.url, quality, size: file.size, provider: 'uhdmovies',
      behaviorHints: { bingeGroup: 'uhdmovies-' + file.server + '-' + quality }
    };
  })).catch(error => { console.log('[UHDMovies] ' + error.message); return []; });
}
function getStreams(id, type, season, episode) {
  const details = providerFetch('https://api.themoviedb.org/3/' + type + '/' + id + '?api_key=439c478a771f35c05022f9feabcca01c').then(response => response.json());
  return Promise.all([details, uhdOrigin()]).then(([data, base]) => {
    const titles = Array.from(new Set([data.title || data.name, data.original_title || data.original_name].filter(Boolean)));
    const year = parseInt(data.release_date || data.first_air_date, 10);
    return uhdFind(base, titles, year, season).then(post => {
      if (!post) return [];
      return uhdPage(post.url).then(html => {
        const $ = uhdLoad(html);
        const links = season ? uhdEpisodeLinks($, post.title, season, episode) : uhdMovieLinks($);
        return Promise.all(links.map(uhdStreams)).then(lists => lists.reduce((all, list) => all.concat(list), []));
      });
    });
  });
}
module.exports = { getStreams: providerGetStreams };
