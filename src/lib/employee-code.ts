/**
 * Sequential formal employee-code generator (MarqNNN).
 *
 * The next code continues from the LAST employee number: if Marq018 is the
 * highest existing employee ID, the next hire gets Marq019. Codes below 1000
 * are zero-padded to 3 digits (Marq001 … Marq999); from 1000 on they are not
 * padded. Non-Marq codes (e.g. PROV- placeholders) are ignored.
 *
 * Previously this logic was copy-pasted in three API routes; it now lives in
 * ONE place so every conversion path issues the same sequence.
 */

export function formatMarqCode(n: number): string {
  return `Marq${n < 1000 ? String(n).padStart(3, '0') : String(n)}`;
}

export async function nextMarqEmployeeCode(db: any): Promise<string> {
  let empCode = 'Marq001';
  try {
    const existingCodes = await db.$queryRawUnsafe(
      `SELECT "employeeId" FROM "Employee"
       WHERE "employeeId" ~ '^Marq[0-9]+$'
       ORDER BY CAST(SUBSTRING("employeeId" FROM 'Marq([0-9]+)') AS INTEGER) DESC
       LIMIT 1`,
    ) as any[];
    if (existingCodes.length > 0 && existingCodes[0]?.employeeId) {
      const match = String(existingCodes[0].employeeId).match(/^Marq(\d+)$/i);
      if (match) empCode = formatMarqCode(parseInt(match[1], 10) + 1);
    }
  } catch (e: any) {
    console.warn('[employee-code] Could not query latest Marq code:', e?.message || e);
  }
  return empCode;
}
