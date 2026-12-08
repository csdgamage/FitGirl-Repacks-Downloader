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
    return { title: 'Pasted links', sourceUrl: null, files: buildFiles(pasted) };
  }
  if (!isSingleUrl) throw new Error('That does not look like a URL or a list of fuckingfast.co links.');

  const html = await fetchText(text);
  const links = html.match(FF_PAGE_RE) || [];
  if (!links.length) throw new Error('No FuckingFast links were found on that page.');
  return { title: titleFromHtml(html), sourceUrl: text, files: buildFiles(links) };
}
