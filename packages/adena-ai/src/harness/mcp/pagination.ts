import { z } from 'zod';

// Explicit continuation or inconsistent counters mean this is not a complete snapshot.
const page = z.object({
  nextCursor: z.string().nullable().optional(),
  next_cursor: z.string().nullable().optional(),
  nextPage: z.union([z.string(), z.number().int().nonnegative(), z.null()]).optional(),
  next_page: z.union([z.string(), z.number().int().nonnegative(), z.null()]).optional(),
  hasMore: z.boolean().optional(),
  has_more: z.boolean().optional(),
  hasNextPage: z.boolean().optional(),
  has_next_page: z.boolean().optional(),
  total: z.number().int().nonnegative().optional(),
  totalCount: z.number().int().nonnegative().optional(),
  total_count: z.number().int().nonnegative().optional(),
  page: z.number().int().nonnegative().optional(),
  totalPages: z.number().int().nonnegative().optional(),
  total_pages: z.number().int().nonnegative().optional(),
});

export function isCompletePage(data: unknown, count: number): boolean {
  const object = z.record(z.string(), z.unknown()).safeParse(data);
  if (!object.success) return false;
  for (const value of [object.data, object.data.pagination, object.data.pageInfo, object.data.page_info]) {
    if (value === undefined) continue;
    const parsed = page.safeParse(value);
    if (!parsed.success) return false;
    const info = parsed.data;
    if (info.hasMore || info.has_more || info.hasNextPage || info.has_next_page || info.nextCursor || info.next_cursor ||
      (info.nextPage !== undefined && info.nextPage !== null && info.nextPage !== '') ||
      (info.next_page !== undefined && info.next_page !== null && info.next_page !== '') ||
      [info.total, info.totalCount, info.total_count].some(total => total !== undefined && total !== count) ||
      (info.page !== undefined && info.page > 1) ||
      [info.totalPages, info.total_pages].some(total => total !== undefined && total > 1)) return false;
  }
  return true;
}
