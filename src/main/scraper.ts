// Reads a repack page (or a pasted list of links) and returns the FuckingFast file links on it.

// File pages look like fuckingfast.co/<id>#<name> (or /f/<id>). Direct links (dl.fuckingfast.co) are excluded.
const FF_PAGE_RE = /https?:\/\/(?:www\.)?fuckingfast\.co\/(?:f\/)?(?!dl\/)[A-Za-z0-9]+(?:#[^\s"'<>]*)?/g;

export function decodeEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

export function fileNameFromLink(link: string): string {
  const hash = link.indexOf('#');
  if (hash !== -1 && hash < link.length - 1) {
    try {
      return decodeURIComponent(link.slice(hash + 1));
    } catch {
      return link.slice(hash + 1);
    }
  }
  return link.split('/').pop() || link;
}

// "fg-selective-videos-hd.part01.rar" -> "fg-selective-videos-hd"
function groupOf(name: string): string {
  const base = name.replace(/\.part\d+\.rar$/i, '').replace(/\.(rar|zip|7z|bin|exe)$/i, '');
  if (/^fg-(selective|optional)-/i.test(base)) return base;
  return 'main';
}

function buildFiles(links: string[]): RepackFile[] {
  const seen = new Set<string>();
  const files: RepackFile[] = [];
  for (const raw of links) {
    const link = decodeEntities(raw).trim();
    const id = link.split('#')[0].replace(/\/+$/, '');
    if (seen.has(id)) continue;
    seen.add(id);
    const name = fileNameFromLink(link);
    const group = groupOf(name);
    files.push({ name, pageUrl: link, group, optional: group !== 'main' });
  }
  // Main files first, then optional groups; natural sort inside each group.
  const collator = new Intl.Collator(undefined, { numeric: true });
  files.sort((a, b) =>
    a.optional !== b.optional ? (a.optional ? 1 : -1) : collator.compare(a.group, b.group) || collator.compare(a.name, b.name)
  );
  return files;
}

function titleFromHtml(html: string): string {
  const h1 = html.match(/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  const t = h1 ? h1[1] : (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || 'Download';
  return decodeEntities(t.replace(/<[^>]+>/g, ''))
    .replace(/\s*[-–]\s*FitGirl Repacks\s*$/i, '')
    .trim();
}

/**
 * input: a page URL, or text containing one or more fuckingfast.co links.
 * fetchText: loads a page through the app's browser session.
 */
export async function scrape(input: string, fetchText: (url: string) => Promise<string>): Promise<ScrapeResult> {
  const text = String(input || '').trim();
  if (!text) throw new Error('Paste a page URL or some links first.');

  const pasted = text.match(FF_PAGE_RE);
  const isSingleUrl = /^https?:\/\/\S+$/.test(text);
  if (pasted && (!isSingleUrl || /fuckingfast\.co/i.test(text))) {
    return { title: 'Pasted links', sourceUrl: null, files: buildFiles(pasted), info: null };
  }
  if (!isSingleUrl) throw new Error('That does not look like a URL or a list of fuckingfast.co links.');

  const html = await fetchText(text);
  const links = html.match(FF_PAGE_RE) || [];
  if (!links.length) throw new Error('No FuckingFast links were found on that page.');
  return { title: titleFromHtml(html), sourceUrl: text, files: buildFiles(links), info: infoFromHtml(html) };
}

// ---------- repack details ----------
/** Plain text of an HTML snippet. */
function textOf(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** "Label: value" from the text, up to the end of its line; null if absent. */
function field(text: string, label: string): string | null {
  const m = new RegExp(`${label}\\s*:\\s*([^\\n]+)`, 'i').exec(text);
  const v = m ? m[1].trim().replace(/\s*\[[^\]]*\]\s*$/, '') : ''; // drop "[Selective Download]"
  return v || null;
}

/**
 * The facts block at the top of a repack post (cover, genres, sizes) and the "Repack Features"
 * list (install size and time).
 */
export function infoFromHtml(html: string): RepackInfo | null {
  const start = html.search(/class="entry-content"/i);
  return start === -1 ? null : infoFromContent(html.slice(start, start + 200000));
}

/** The same, from a post's content alone (what the site's posts API returns). */
export function infoFromContent(body: string): RepackInfo | null {
  const headEnd = body.search(/Download Mirrors/i);
  const head = textOf(headEnd > 0 ? body.slice(0, headEnd) : body.slice(0, 6000));
  const img = /<img[^>]+src="(https?:\/\/[^"]+)"/i.exec(headEnd > 0 ? body.slice(0, headEnd) : body.slice(0, 6000));

  const features = /Repack Features[\s\S]*?<ul>([\s\S]*?)<\/ul>/i.exec(body);
  const items = features ? features[1].split(/<li[^>]*>/i).map(textOf).filter(Boolean) : [];
  const item = (re: RegExp) => {
    const hit = items.find((i) => re.test(i));
    return hit ? hit.replace(re, '').replace(/^[\s:]+/, '').trim() || null : null;
  };

  const info: RepackInfo = {
    cover: img ? decodeEntities(img[1]) : null,
    genres: field(head, 'Genres/Tags') || field(head, 'Genres'),
    companies: field(head, 'Compan(?:y|ies)'),
    languages: field(head, 'Languages'),
    originalSize: field(head, 'Original Size'),
    repackSize: field(head, 'Repack Size'),
    installSize: item(/^HDD space after installation/i),
    installTime: item(/^Installation takes/i)?.replace(/^\([^)]*\)\s*:?\s*/, '') || null, // drop "(one language, ...):"
  };
  return Object.values(info).some(Boolean) ? info : null;
}

// ---------- search ----------
const SITE = 'https://fitgirl-repacks.site';

const PER_PAGE = 10;
const REPACK_CATEGORY = 5; // "Lossless Repack": leaves out site news and update digests

interface ApiPost {
  link: string;
  date: string;
  title: { rendered: string };
  content: { rendered: string };
}

/**
 * Searches the repack site. page counts from 1; each page has up to 10 results.
 * The site's posts API gives each post's content, so the results come with their cover and sizes.
 * If the API is unavailable, the site's search page is read instead (no covers there).
 */
export async function search(query: string, page: number, fetchText: (url: string) => Promise<string>): Promise<SearchPage> {
  const q = String(query || '').trim();
  if (!q) throw new Error('Type a game name to search for.');
  const n = Math.max(1, Math.floor(page) || 1);
  const api =
    `${SITE}/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&categories=${REPACK_CATEGORY}` +
    `&orderby=relevance&per_page=${PER_PAGE}&page=${n}&_fields=link,date,title,content`;
  let posts: ApiPost[] | null = null;
  try {
    const data: unknown = JSON.parse(await fetchText(api));
    if (Array.isArray(data)) posts = data as ApiPost[];
  } catch (e) {
    if (n > 1 && /HTTP 400/.test(String(e))) return { results: [], hasMore: false }; // past the last page
  }
  if (posts) {
    const results = posts.map((p): SearchResult => {
      const info = infoFromContent(p.content?.rendered || '');
      return {
        title: textOf(p.title?.rendered || ''),
        url: p.link,
        date: p.date || null,
        repackSize: info?.repackSize ?? null,
        originalSize: info?.originalSize ?? null,
        cover: info?.cover ?? null,
      };
    });
    return { results, hasMore: posts.length === PER_PAGE };
  }
  return searchPage(q, n, fetchText);
}

/** The site's own search page: same results, without covers. */
async function searchPage(q: string, n: number, fetchText: (url: string) => Promise<string>): Promise<SearchPage> {
  const url = `${SITE}/${n > 1 ? `page/${n}/` : ''}?s=${encodeURIComponent(q)}`;
  let html: string;
  try {
    html = await fetchText(url);
  } catch (e) {
    if (n > 1 && /HTTP 404/.test(String(e))) return { results: [], hasMore: false }; // past the last page
    throw e;
  }
  const results: SearchResult[] = [];
  for (const [article] of html.matchAll(/<article[\s\S]*?<\/article>/gi)) {
    const link = /<h1[^>]*class="entry-title"[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(article);
    if (!link) continue;
    const summary = textOf((/class="entry-summary"[^>]*>([\s\S]*?)<\/div>/i.exec(article) || [])[1] || '');
    const repackSize = /Repack Size\s*:\s*(.+?)(?=\s*(?:\[|Download Mirrors|$))/i.exec(summary);
    const originalSize = /Original Size\s*:\s*(.+?)(?=\s*(?:Repack Size|Download Mirrors|$))/i.exec(summary);
    // Site news ("Upcoming repacks" and so on) aren't repacks.
    if (!/category-lossless-repack/i.test(article) && !repackSize) continue;
    results.push({
      title: textOf(link[2]),
      url: decodeEntities(link[1]),
      date: (/<time[^>]+datetime="([^"]+)"/i.exec(article) || [])[1] || null,
      repackSize: repackSize ? repackSize[1].trim() : null,
      originalSize: originalSize ? originalSize[1].trim() : null,
      cover: null,
    });
  }
  return { results, hasMore: /class="next page-numbers"/i.test(html) };
}
