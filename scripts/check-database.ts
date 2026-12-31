import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const sql = postgres(url, { prepare: false, max: 1 });
try {
  const [row] = await sql<{ table_count: number }[]>`
    SELECT count(*)::int AS table_count FROM information_schema.tables WHERE table_schema = 'public'
  `;
  if (!row || row.table_count < 15) throw new Error(`Expected at least 15 public tables, found ${row?.table_count ?? 0}`);
  const [trace] = await sql<{ trace_count: number }[]>`
    SELECT count(*)::int AS trace_count FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'decision_traces'
  `;
  if (!trace || trace.trace_count !== 1) throw new Error("Expected decision_traces table");
  await sql`SELECT athlete_id, item_key, version, on_date, payload, created_at FROM everyday_records LIMIT 0`;
  console.log(`Database schema verified (${row.table_count} tables, decision traces and everyday records available)`);
} finally {
  await sql.end();
}
