/* Schema-drift guard for the Shift table healing (see ensure-columns.ts).
 *
 * prisma/schema.prisma declares the Shift model; SHIFT_COLUMN_SQL must cover
 * every scalar field so a missing column can never 500 the shifts API again.
 * This test parses the schema file and fails on any uncovered scalar field —
 * when it fails, add the column to SHIFT_COLUMN_SQL with a matching type.
 *
 * Run: node --test src/lib/shift-master/ensure-columns.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { SHIFT_COLUMN_SQL, ensureShiftColumns, resetShiftColumnsCacheForTests } from "./ensure-columns.ts";

const here = dirname(fileURLToPath(import.meta.url))
const schemaPath = join(here, "../../../prisma/schema.prisma")

/** Scalar field names of `model Shift { … }` from schema.prisma. */
function shiftSchemaFields(schemaText: string): Array<{ name: string; type: string }> {
  const m = schemaText.match(/^model Shift \{([\s\S]*?)^\}/m)
  assert.ok(m, "model Shift not found in prisma/schema.prisma")
  const fields: Array<{ name: string; type: string }> = []
  for (const line of m[1].split("\n")) {
    const f = line.match(/^\s{2}([a-zA-Z]\w*)\s+([A-Za-z][\w?]+)/)
    if (!f) continue
    const [, name, type] = f
    // skip relations (type is another model) and block attributes (@@…)
    if (/^[A-Z]/.test(type) && !['String', 'Int', 'Float', 'Boolean', 'Json', 'DateTime'].includes(type.replace('?', ''))) continue
    fields.push({ name, type })
  }
  return fields
}

test("schema drift guard: every scalar Shift column has an ALTER entry", () => {
  const fields = shiftSchemaFields(readFileSync(schemaPath, "utf8"))
  assert.ok(fields.length >= 30, `expected a full Shift model, parsed ${fields.length} fields`)
  const managed = new Set(["id", "createdAt", "updatedAt"])
  const missing = fields.filter(f => !managed.has(f.name) && !(f.name in SHIFT_COLUMN_SQL)).map(f => f.name)
  assert.deepEqual(
    missing,
    [],
    `prisma/schema.prisma has Shift columns with no healing ALTER: ${missing.join(", ")} — add them to SHIFT_COLUMN_SQL or the shifts API will 500 on drifted tenant DBs`,
  )
})

test("departments (the column that broke creation) is covered", () => {
  assert.ok("departments" in SHIFT_COLUMN_SQL, "departments must be healed — its absence was the original 500")
  assert.match(SHIFT_COLUMN_SQL.departments, /JSONB/)
})

test("every ALTER statement is idempotent (ADD COLUMN IF NOT EXISTS)", () => {
  for (const [col, sql] of Object.entries(SHIFT_COLUMN_SQL)) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS "${col}"`), `${col}: not idempotent`)
  }
})

test("ensureShiftColumns runs every statement against the db and caches", async () => {
  resetShiftColumnsCacheForTests()
  const executed: string[] = []
  const db = { $executeRawUnsafe: async (sql: string) => { executed.push(sql) } }
  await ensureShiftColumns(db)
  const firstCount = executed.length
  assert.equal(firstCount, Object.keys(SHIFT_COLUMN_SQL).length, "every column ALTER runs once")
  await ensureShiftColumns(db)
  assert.equal(executed.length, firstCount, "second call is cached — no extra statements")
})

test("a failing statement is swallowed so healing can never cause a 500", async () => {
  resetShiftColumnsCacheForTests()
  const db = { $executeRawUnsafe: async () => { throw new Error('relation "Shift" is locked') } }
  await assert.doesNotReject(() => ensureShiftColumns(db))
})
