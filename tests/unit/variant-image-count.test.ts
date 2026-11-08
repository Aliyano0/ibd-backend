/**
 * Variant photo count (spec 050 Phase 2).
 *
 * The storefront asks for a variant's images only when it has some, so `GET /products/:id/variants`
 * now says how many each variant has (`imageCount`). It comes from a `_count` in the same query, not
 * a query per variant. The database is stubbed.
 */

import { jest, describe, it, expect } from '@jest/globals';

const findMany = jest.fn<(a: any) => Promise<any>>(async () => [
  { id: 'v1', productId: 'p1', attributes: '{"color":"red"}', _count: { images: 2 } },
  { id: 'v2', productId: 'p1', attributes: { color: 'blue' }, _count: { images: 0 } },
]);
const db = {
  product: { findUnique: jest.fn(async () => ({ id: 'p1', isActive: true })) },
  productVariant: { findMany: (a: any) => findMany(a) },
};
jest.unstable_mockModule('@config/database.js', () => ({ prisma: db }));

const svc = await import('@services/product.service.js');

describe('getVariantsByProduct', () => {
  it('returns each variant\'s photo count as imageCount, without the raw _count', async () => {
    const variants = (await svc.getVariantsByProduct('p1')) as any[];
    expect(variants.map((v) => v.imageCount)).toEqual([2, 0]);
    expect(variants.every((v) => !('_count' in v))).toBe(true);
    expect(variants[0].attributes).toEqual({ color: 'red' }); // JSON string still parsed
  });

  it('counts images in the same query', async () => {
    findMany.mockClear();
    await svc.getVariantsByProduct('p1');
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].include).toEqual({ _count: { select: { images: true } } });
  });
});
