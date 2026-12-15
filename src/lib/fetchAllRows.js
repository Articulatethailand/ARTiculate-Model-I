// Supabase returns at most a fixed number of rows per request (1,000 by default),
// so a single select can silently drop rows. This reads every page instead.
// makeQuery must build a fresh, fully ordered query each time; include a unique
// column (such as id) last in the ordering so pages never overlap or skip rows.
// It stops on an empty page rather than a short one, because the server limit
// can be lower than pageSize.
export async function fetchAllRows(makeQuery, { pageSize = 1000 } = {}) {
  const rows = []
  for (;;) {
    const { data, error } = await makeQuery().range(rows.length, rows.length + pageSize - 1)
    if (error) throw new Error(error.message || String(error))
    if (!data?.length) return rows
    rows.push(...data)
  }
}
