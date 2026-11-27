// Supabase returns at most 1,000 rows per request by default. Season-long
// pick totals pass that late in the season, so page through everything.
// `makeQuery` must return a fresh query each call (with a stable order).
export async function fetchAllRows(makeQuery, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}
