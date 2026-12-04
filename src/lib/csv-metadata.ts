/**
 * CSV Metadata Header Utility
 *
 * Provides functions for:
 * 1. Generating CSV/template files with a standard metadata header:
 *    - Report Name / Template Name
 *    - Company Name
 *    - Download Date (DD-MM-YYYY)
 * 2. Parsing uploaded CSV files that contain the metadata header — the
 *    parser skips the metadata rows and finds the actual column header row
 *    so the upload process is not affected by the additional information.
 *
 * Used by:
 * - /api/reports/export (server-side CSV/Excel generation)
 * - Bulk Policy Mapping template download + upload parser
 * - Any other CSV download/upload in the HRMS portal
 */

/**
 * Formats the current date as DD-MM-YYYY (per the spec example: 04-12-2026).
 */
export function formatDownloadDate(date: Date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Builds the standard metadata header lines that appear at the top of every
 * downloaded CSV/template file.
 *
 * @param reportName  The report or template name (e.g., "Employee Leave Report", "Bulk Policy Mapping Template")
 * @param companyName The company name (dynamically fetched based on the selected company)
 * @returns Array of header lines, e.g., ["Report Name: ...", "Company Name: ...", "Download Date: ..."]
 */
export function buildMetadataHeader(
  reportName: string,
  companyName: string,
): string[] {
  return [
    `Report Name: ${reportName}`,
    `Company Name: ${companyName || '—'}`,
    `Download Date: ${formatDownloadDate()}`,
    '', // blank line separating metadata from column headers
  ];
}

/**
 * Generates a full CSV string with the metadata header + column headers + data rows.
 *
 * @param reportName  The report name
 * @param companyName The company name
 * @param headers     Column header strings
 * @param rows        Data rows (array of arrays, same order as headers)
 * @returns Full CSV string
 */
export function generateCSVWithMetadata(
  reportName: string,
  companyName: string,
  headers: string[],
  rows: (string | number | null)[][],
): string {
  const lines: string[] = buildMetadataHeader(reportName, companyName);
  // Column header
  lines.push(headers.map(h => `"${h}"`).join(','));
  // Data rows
  for (const row of rows) {
    lines.push(
      row.map(val => {
        const s = String(val ?? '');
        return `"${s.replace(/"/g, '""')}"`;
      }).join(','),
    );
  }
  return lines.join('\n');
}

/**
 * Generates a Bulk Policy Mapping template CSV with the metadata header.
 *
 * The template has columns: Employee ID, Employee Name, Leave Policy ID
 * (or Leave Policy Name), and sample data rows.
 *
 * @param companyName The company name for the metadata header
 * @returns CSV string
 */
export function generateBulkPolicyMappingTemplate(companyName: string): string {
  const headers = ['Employee ID', 'Employee Name', 'Leave Policy ID', 'Leave Policy Name'];
  const sampleRows: (string | number)[][] = [
    ['EMP001', 'John Doe', 'policy-001', 'Casual Leave Policy'],
    ['EMP002', 'Jane Smith', 'policy-002', 'Sick Leave Policy'],
  ];
  return generateCSVWithMetadata(
    'Bulk Policy Mapping Template',
    companyName,
    headers,
    sampleRows,
  );
}

// ─── Upload parsing ───────────────────────────────────────────────────

/**
 * Metadata header row prefixes that the parser should skip.
 * These are the lines added by buildMetadataHeader() above.
 */
const METADATA_PREFIXES = [
  'Report Name:',
  'Company Name:',
  'Download Date:',
  'Template Name:',
];

/**
 * Parses an uploaded CSV that may contain a metadata header at the top.
 * The parser:
 * 1. Splits the CSV into lines.
 * 2. Skips any leading lines that start with a metadata prefix (e.g., "Report Name: ...").
 * 3. Skips blank lines.
 * 4. The first non-metadata, non-blank line is treated as the column header.
 * 5. Subsequent lines are data rows.
 *
 * This ensures the upload process is NOT affected by the additional metadata
 * rows added by the download template.
 *
 * @param csvText The raw CSV text from the uploaded file
 * @returns { headers: string[], rows: Record<string, string>[] }
 */
export function parseCSVWithMetadata(csvText: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const allLines = csvText.split(/\r?\n/);

  // Find the column header row: the first line that is NOT a metadata line
  // and NOT blank.
  let headerLineIndex = -1;
  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i].trim();
    if (line === '') continue; // skip blank lines
    const isMetadata = METADATA_PREFIXES.some(prefix => line.startsWith(prefix));
    if (!isMetadata) {
      headerLineIndex = i;
      break;
    }
  }

  if (headerLineIndex === -1) {
    return { headers: [], rows: [] };
  }

  // Parse the header line (handle quoted values)
  const headers = parseCSVLine(allLines[headerLineIndex]);

  // Parse data rows (everything after the header line)
  const rows: Record<string, string>[] = [];
  for (let i = headerLineIndex + 1; i < allLines.length; i++) {
    const line = allLines[i].trim();
    if (line === '') continue; // skip blank lines
    const values = parseCSVLine(line);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j] ?? '';
    }
    rows.push(row);
  }

  return { headers, rows };
}

/**
 * Parses a single CSV line, handling quoted values and escaped quotes.
 */
function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          // Escaped quote
          current += '"';
          i++;
        } else {
          // End of quoted section
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ',') {
        result.push(current);
        current = '';
      } else {
        current += char;
      }
    }
  }
  result.push(current);
  return result;
}
