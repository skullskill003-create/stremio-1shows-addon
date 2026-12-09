import express from 'express';
import axios from 'axios';
import * as cheerio from 'cheerio';
import cors from 'cors';

const app = express();
const PORT = process.env.PORT || 7000;

const BASE_URL = 'https://1shows.watch';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

app.use(cors());
app.use(express.json());

// In-memory cache
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getCache(key) {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.timestamp < CACHE_TTL) {
    return entry.data;
  }
  return null;
}

function setCache(key, data) {
  cache.set(key, { data, timestamp: Date.now() });
}

async function fetchWithCache(url, options = {}) {
  const cacheKey = url + JSON.stringify(options);
  const cached = getCache(cacheKey);
  if (cached) return cached;

  try {
    const response = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, ...options.headers },
      timeout: 15000,
      ...options
    });
    setCache(cacheKey, response.data);
    return response.data;
  } catch (error) {
    console.error(`Fetch error for ${url}:`, error.message);
    throw error;
  }
}

// ==================== MANIFEST ====================
const manifest = {
  id: 'org.1shows.stremio',
  version: '1.0.0',
  name: '1Shows.watch',
  description: 'Watch Movies and TV Series from 1shows.watch',
  logo: 'https://1shows.watch/favicon.ico',
  background: 'https://1shows.watch/banner.jpg',
  types: ['movie', 'series'],
  idPrefixes: ['1shows:'],
  catalogs: [
    {
      type: 'movie',
      id: '1shows-movies',
      name: '1Shows Movies',
      extra: [{ name: 'genre', isRequired: false, options: [] }],
      search: true,
    },
    {
      type: 'series',
      id: '1shows-series',
      name: '1Shows Series',
      extra: [{ name: 'genre', isRequired: false, options: [] }],
      search: true,
    },
  ],
  resources: ['catalog', 'meta', 'stream'],
};

app.get('/manifest.json', (req, res) => {
  res.json(manifest);
});

// ==================== HELPERS ====================
function extractIdFromUrl(url) {
  // Try to extract meaningful slug from various URL patterns
  // Patterns: /movie/slug, /movies/slug, /series/slug, /tv-series/slug, etc.
  const patterns = [
    /\/(?:movie|movies|film|films|series|tv-series|tv|show)\/([^/?#]+)/,
    /\/([^/?#]+)(?:\/|$)/
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match && match[1] && !match[1].includes('.')) {
      return match[1];
    }
  }

  // Fallback: use the last path segment
  const parts = url.split('/').filter(p => p && !p.includes('.'));
  return parts[parts.length - 1] || url;
}

function buildStremioId(type, slug) {
  return `1shows:${type}:${slug}`;
}

function parseStremioId(id) {
  const match = id.match(/^1shows:(movie|series):(.+)$/);
  if (match) return { type: match[1], slug: match[2] };
  return null;
}

// ==================== SCRAPING FUNCTIONS ====================

// Try multiple possible URL patterns for the site
const CATALOG_PATHS = {
  movie: ['movies', 'movie', 'films', 'film'],
  series: ['serie', 'series', 'tv-series', 'tv', 'shows'],
};

async function tryFetchCatalog(type, genre = '', page = 1) {
  const paths = CATALOG_PATHS[type] || [type];

  for (const path of paths) {
    const url = `${BASE_URL}/${path}${genre ? `/genre/${genre}` : ''}${page > 1 ? `/page/${page}` : ''}`;
    try {
      const html = await fetchWithCache(url);
      // Check if we got a valid page (not 404)
      const $ = cheerio.load(html);
      const title = $('title').text().toLowerCase();
      if (!title.includes('404') && !title.includes('unavailable') && !title.includes('not found')) {
        return { html, url, path };
      }
    } catch (error) {
      // Continue to next path
      continue;
    }
  }

  // If all paths fail, try the base URL
  try {
    const html = await fetchWithCache(BASE_URL);
    return { html, url: BASE_URL, path: '' };
  } catch {
    throw new Error(`All catalog paths failed for ${type}`);
  }
}

async function scrapeCatalog(type, genre = '', page = 1) {
  const { html, url, path } = await tryFetchCatalog(type, genre, page);
  const $ = cheerio.load(html);

  const metas = [];

  // Try multiple selectors for the movie/series cards
  $('.movie-item, .tv-item, .item, .card, [class*="poster"], [class*="movie"], [class*="film"], [class*="show"], .poster, .thumb').each((i, el) => {
    const $el = $(el);
    const link = $el.find('a').first().attr('href') || $el.attr('href');
    const title = $el.find('img').attr('alt') || $el.find('.title').text().trim() || $el.find('h3').text().trim() || $el.find('h2').text().trim() || $el.find('h4').text().trim();
    const poster = $el.find('img').attr('data-src') || $el.find('img').attr('src') || $el.find('img').attr('data-original') || $el.find('img').attr('data-srcset');
    const year = $el.find('.year, [class*="year"]').text().trim().match(/\d{4}/)?.[0];
    const rating = $el.find('.rating, [class*="rating"]').text().trim();

    if (link && title && title.length > 1) {
      const slug = extractIdFromUrl(link);
      metas.push({
        id: buildStremioId(type, slug),
        type,
        name: title,
        poster: poster ? (poster.startsWith('http') ? poster : BASE_URL + poster) : '',
        year: year || undefined,
        description: `Watch ${title} on 1shows.watch`,
      });
    }
  });

  // Fallback: try to find any links that look like movie/series pages
  if (metas.length === 0) {
    $('a[href*="/movie/"], a[href*="/movies/"], a[href*="/film/"], a[href*="/series/"], a[href*="/tv/"], a[href*="/show/"]').each((i, el) => {
      const $el = $(el);
      const link = $el.attr('href');
      const title = $el.find('img').attr('alt') || $el.text().trim();
      const poster = $el.find('img').attr('data-src') || $el.find('img').attr('src');

      if (link && title && title.length > 2) {
        const slug = extractIdFromUrl(link);
        const isMovie = link.includes('/movie/') || link.includes('/movies/') || link.includes('/film/');
        metas.push({
          id: buildStremioId(isMovie ? 'movie' : 'series', slug),
          type: isMovie ? 'movie' : 'series',
          name: title,
          poster: poster ? (poster.startsWith('http') ? poster : BASE_URL + poster) : '',
          description: `Watch ${title} on 1shows.watch`,
        });
      }
    });
  }

  // Additional fallback: look for any anchor with image inside
  if (metas.length === 0) {
    $('a:has(img)').each((i, el) => {
      const $el = $(el);
      const link = $el.attr('href');
      const img = $el.find('img').first();
      const title = img.attr('alt') || img.attr('title') || $el.attr('title') || '';
      const poster = img.attr('data-src') || img.attr('src') || img.attr('data-original');

      if (link && title && title.length > 2) {
        const slug = extractIdFromUrl(link);
        const isMovie = link.includes('/movie/') || link.includes('/movies/') || link.includes('/film/');
        metas.push({
          id: buildStremioId(isMovie ? 'movie' : 'series', slug),
          type: isMovie ? 'movie' : 'series',
          name: title,
          poster: poster ? (poster.startsWith('http') ? poster : BASE_URL + poster) : '',
          description: `Watch ${title} on 1shows.watch`,
        });
      }
    });
  }

  // Deduplicate by ID
  const seen = new Set();
  const uniqueMetas = metas.filter(m => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });

  return uniqueMetas.slice(0, 50); // Limit results
}

async function scrapeMeta(type, slug) {
  // Try multiple paths for the detail page
  const paths = CATALOG_PATHS[type] || [type];
  let html = null;
  let finalUrl = '';

  for (const path of paths) {
    const url = `${BASE_URL}/${path}/${slug}`;
    try {
      html = await fetchWithCache(url);
      const $ = cheerio.load(html);
      const title = $('title').text().toLowerCase();
      if (!title.includes('404') && !title.includes('unavailable') && !title.includes('not found')) {
        finalUrl = url;
        break;
      }
    } catch {
      continue;
    }
  }

  if (!html) {
    throw new Error(`Failed to fetch meta for ${type}/${slug}`);
  }

  const $ = cheerio.load(html);

  // Extract metadata
  const title = $('h1').first().text().trim() || $('.title').first().text().trim() || $('meta[property="og:title"]').attr('content') || slug;
  const poster = $('meta[property="og:image"]').attr('content') || $('.poster img').attr('src') || $('.movie-poster img').attr('src') || '';
  const description = $('meta[property="og:description"]').attr('content') || $('.description').text().trim() || $('.plot').text().trim() || `Watch ${title} on 1shows.watch`;
  const year = $('.year, [class*="year"]').first().text().trim().match(/\d{4}/)?.[0];
  const genre = $('.genre, [class*="genre"]').first().text().trim();
  const rating = $('.rating, [class*="rating"]').first().text().trim();
  const director = $('.director, [class*="director"]').first().text().trim();
  const cast = $('.cast, [class*="cast"]').first().text().trim();

  const meta = {
    id: buildStremioId(type, slug),
    type,
    name: title,
    poster: poster.startsWith('http') ? poster : (poster ? BASE_URL + poster : ''),
    description,
    year: year || undefined,
    genres: genre ? [genre] : undefined,
    director: director || undefined,
    cast: cast ? cast.split(',').map(c => c.trim()) : undefined,
    imdbRating: rating || undefined,
  };

  // For series, try to get seasons/episodes
  if (type === 'series') {
    meta.videos = [];
    $('.season, .episode, [class*="season"], [class*="episode"]').each((i, el) => {
      const $el = $(el);
      const seasonNum = parseInt($el.attr('data-season') || $el.find('[data-season]').attr('data-season') || '1');
      const episodeNum = parseInt($el.attr('data-episode') || $el.find('[data-episode]').attr('data-episode') || '1');
      const epTitle = $el.find('.title, h3, h4').text().trim() || `Episode ${episodeNum}`;
      const epLink = $el.find('a').attr('href');

      if (epLink) {
        const epSlug = extractIdFromUrl(epLink);
        meta.videos.push({
          id: buildStremioId('series', `${slug}:s${seasonNum}e${episodeNum}`),
          title: epTitle,
          season: seasonNum,
          episode: episodeNum,
          released: $el.find('.date, [class*="date"]').text().trim() || undefined,
        });
      }
    });
  }

  return meta;
}

async function scrapeStreams(type, slug) {
  // Try multiple paths for the detail page
  const paths = CATALOG_PATHS[type] || [type];
  let html = null;
  let finalUrl = BASE_URL;
  let pagePath = '';

  for (const path of paths) {
    const url = `${BASE_URL}/${path}/${slug}`;
    try {
      html = await fetchWithCache(url);
      const $ = cheerio.load(html);
      const title = $('title').text().toLowerCase();
      if (!title.includes('404') && !title.includes('unavailable') && !title.includes('not found')) {
        finalUrl = url;
        pagePath = path;
        break;
      }
      html = null;
    } catch {
      continue;
    }
  }

  if (!html) {
    return [{
      title: 'Open in 1Shows.watch',
      url: BASE_URL,
      behaviorHints: { notWebReady: true },
    }];
  }

  const $ = cheerio.load(html);

  const streams = [];

  // Extract token from watch_block or wrapper
  const token = $('.watch_block').attr('data-token') ||
                $('[data-token]').first().attr('data-token') ||
                '';

  // If token found, fetch servers via AJAX (try both players and players_show)
  if (token) {
    const tryParams = type === 'series' ? ['players_show', 'players'] : ['players', 'players_show'];

    for (const param of tryParams) {
      try {
        const ajaxUrl = `${BASE_URL}/ajax/ajax.php`;
        const response = await axios.post(ajaxUrl, new URLSearchParams({ [param]: token }), {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': USER_AGENT,
            'X-Requested-With': 'XMLHttpRequest',
            'Referer': finalUrl,
          },
          timeout: 10000,
        });

        const servers = Array.isArray(response.data) ? response.data : (response.data ? [response.data] : []);

        if (servers.length > 0) {
          servers.forEach((server, idx) => {
            if (server.link) {
              const name = server.name || `Server ${idx + 1}`;
              streams.push({
                title: name,
                url: server.link,
                behaviorHints: {
                  notWebReady: true, // iframe embeds need to load in Stremio web player
                },
                subtitles: server.sub_info ? [{
                  url: server.sub_info,
                  lang: 'en',
                }] : undefined,
              });
            }
          });
          break; // Success, don't try other params
        }
      } catch (error) {
        console.error(`AJAX servers fetch failed (${param}):`, error.message);
      }
    }
  }

  // Fallback: Look for iframes in page
  if (streams.length === 0) {
    $('iframe').each((i, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src');
      if (src && (src.includes('embed') || src.includes('player') || src.includes('stream') || src.includes('video'))) {
        streams.push({
          title: '1Shows Player',
          url: src.startsWith('http') ? src : (src.startsWith('//') ? 'https:' + src : BASE_URL + src),
          behaviorHints: { notWebReady: true },
        });
      }
    });
  }

  // Fallback: Look for video sources in scripts
  if (streams.length === 0) {
    $('script').each((i, el) => {
      const content = $(el).html() || '';
      const urls = content.match(/["'](https?:\/\/[^"']+\.(?:m3u8|mp4|mkv|webm)[^"']*)["']/g) || [];
      urls.forEach(u => {
        const cleanUrl = u.slice(1, -1);
        if (!streams.some(s => s.url === cleanUrl)) {
          streams.push({
            title: 'Direct Stream',
            url: cleanUrl,
          });
        }
      });
    });
  }

  // Fallback: data-src/video/embed attributes
  if (streams.length === 0) {
    $('[data-src], [data-video], [data-embed]').each((i, el) => {
      const src = $(el).attr('data-src') || $(el).attr('data-video') || $(el).attr('data-embed');
      if (src && (src.includes('http') || src.includes('embed') || src.includes('player'))) {
        const fullUrl = src.startsWith('http') ? src : (src.startsWith('//') ? 'https:' + src : BASE_URL + src);
        if (!streams.some(s => s.url === fullUrl)) {
          streams.push({
            title: '1Shows Stream',
            url: fullUrl,
            behaviorHints: { notWebReady: true },
          });
        }
      }
    });
  }

  // Final fallback: open in browser
  if (streams.length === 0) {
    streams.push({
      title: 'Open in 1Shows.watch',
      url: finalUrl,
      behaviorHints: { notWebReady: true },
    });
  }

  return streams;
}

// ==================== CATALOG ENDPOINTS ====================
app.get('/catalog/:type/:id.json', async (req, res) => {
  try {
    const { type, id } = req.params;
    const { genre, skip = 0 } = req.query;

    if (!['movie', 'series'].includes(type)) {
      return res.status(404).json({ metas: [] });
    }

    const page = Math.floor(Number(skip) / 20) + 1;
    const metas = await scrapeCatalog(type, genre || '', page);

    res.json({ metas });
  } catch (error) {
    console.error('Catalog error:', error);
    res.json({ metas: [] });
  }
});

// ==================== META ENDPOINTS ====================
app.get('/meta/:type/:id.json', async (req, res) => {
  try {
    const { type, id } = req.params;
    const parsed = parseStremioId(id);

    if (!parsed || parsed.type !== type) {
      return res.status(404).json({ meta: null });
    }

    const meta = await scrapeMeta(type, parsed.slug);
    res.json({ meta });
  } catch (error) {
    console.error('Meta error:', error);
    res.json({ meta: null });
  }
});

// ==================== STREAM ENDPOINTS ====================
app.get('/stream/:type/:id.json', async (req, res) => {
  try {
    const { type, id } = req.params;
    const parsed = parseStremioId(id);

    if (!parsed || parsed.type !== type) {
      return res.status(404).json({ streams: [] });
    }

    // Handle series episodes (format: slug:s1e2)
    let slug = parsed.slug;
    if (type === 'series' && slug.includes(':s')) {
      slug = slug.split(':s')[0];
    }

    const streams = await scrapeStreams(type, slug);
    res.json({ streams });
  } catch (error) {
    console.error('Stream error:', error);
    res.json({ streams: [] });
  }
});

// ==================== HEALTH CHECK ====================
app.get('/health', (req, res) => {
  res.json({ status: 'ok', addon: '1shows.watch', version: '1.0.0' });
});

// ==================== START SERVER ====================
app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║           1Shows.watch Stremio Addon Running                ║
╠══════════════════════════════════════════════════════════════╣
║  Manifest:    http://localhost:${PORT}/manifest.json           ║
║  Health:      http://localhost:${PORT}/health                  ║
║                                                              ║
║  To install in Stremio:                                      ║
║  1. Open Stremio → Addons → Community Addons                ║
║  2. Paste: http://localhost:${PORT}/manifest.json              ║
║  3. Click "Install"                                          ║
╚══════════════════════════════════════════════════════════════╝
  `);
});