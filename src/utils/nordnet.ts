const NORDNET_MINI_FUTURES = 'https://www.nordnet.fi/etp/warrantit/minifutuurit/lista';

// Company-form words that Nordnet's free-text search doesn't match on,
// e.g. "NVIDIA Corporation" is listed under "NVIDIA".
const SUFFIXES = [
  'incorporated', 'inc', 'corporation', 'corp', 'company', 'co', 'limited', 'ltd',
  'plc', 'llc', 'lp', 'holdings', 'holding', 'group', 'oyj', 'abp', 'oy', 'ab', 'asa',
  'as', 'a/s', 'se', 'sa', 'nv', 'n.v.', 'ag', 'class a', 'class b', 'class c',
  'ordinary shares', 'common stock', 'ord', 'adr', 'ads',
];

const SUFFIX_PATTERN = new RegExp(
  `[\\s,.]+(${SUFFIXES.map(s => s.replace(/[./]/g, m => `\\${m}`)).join('|')})\\.?$`,
  'i'
);

/** The company name as Nordnet's search knows it: lowercase, no Inc/Corp/Oyj etc. */
export function miniFutureSearchTerm(name: string): string {
  let term = name.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
  let previous = '';
  while (term !== previous) {
    previous = term;
    term = term
      .replace(SUFFIX_PATTERN, '')
      .replace(/\s+[A-C]$/, '') // share series, e.g. "Sampo Oyj A"
      .replace(/\.com$/i, '') // "Amazon.com Inc"
      .trim();
  }
  return (term || name.trim()).toLowerCase();
}

export function nordnetMiniFuturesUrl(name: string): string {
  const params = new URLSearchParams({ freeTextSearch: miniFutureSearchTerm(name), currency: 'EUR' });
  return `${NORDNET_MINI_FUTURES}?${params.toString()}`;
}
