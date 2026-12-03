import { describe, expect, it } from 'vitest';
import { miniFutureSearchTerm, nordnetMiniFuturesUrl } from './nordnet';

describe('miniFutureSearchTerm', () => {
  it.each([
    ['NVIDIA Corporation', 'nvidia'],
    ['Apple Inc', 'apple'],
    ['Meta Platforms Inc.', 'meta platforms'],
    ['Tesla, Inc.', 'tesla'],
    ['Alphabet Inc Class A', 'alphabet'],
    ['Advanced Micro Devices Inc', 'advanced micro devices'],
    ['Amazon.com Inc', 'amazon'],
    ['Nokia Oyj', 'nokia'],
    ['Sampo Oyj A', 'sampo'],
    ['Nordea Bank Abp', 'nordea bank'],
    ['UPM-Kymmene Oyj', 'upm-kymmene'],
    ['Novo Nordisk A/S', 'novo nordisk'],
    ['ASML Holding NV', 'asml'],
  ])('%s → %s', (name, term) => {
    expect(miniFutureSearchTerm(name)).toBe(term);
  });

  it('keeps a name that is only a suffix word', () => {
    expect(miniFutureSearchTerm('Corp')).toBe('corp');
  });
});

describe('nordnetMiniFuturesUrl', () => {
  it('searches EUR mini futures by company name', () => {
    expect(nordnetMiniFuturesUrl('NVIDIA Corporation')).toBe(
      'https://www.nordnet.fi/etp/warrantit/minifutuurit/lista?freeTextSearch=nvidia&currency=EUR'
    );
  });

  it('encodes spaces and special characters', () => {
    expect(nordnetMiniFuturesUrl('Meta Platforms Inc.')).toBe(
      'https://www.nordnet.fi/etp/warrantit/minifutuurit/lista?freeTextSearch=meta+platforms&currency=EUR'
    );
  });
});
