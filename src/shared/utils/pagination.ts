// ---------------------------------------------------------------------------
// Pagination utility
// ---------------------------------------------------------------------------

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: PaginationMeta;
}

/**
 * Wraps a data array with standardised pagination metadata.
 */
export function paginate<T>(
  data: T[],
  total: number,
  page: number,
  limit: number
): PaginatedResponse<T> {
  return {
    data,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
}

/**
 * Parses and sanitises page / limit query params from a raw request.
 */
export function parsePagination(query: { page?: string | number; limit?: string | number }): {
  page: number;
  limit: number;
  offset: number;
} {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

/**
 * Builds a standard success response envelope.
 */
export function success<T>(data: T, message = "OK") {
  return { success: true, message, data } as const;
}
