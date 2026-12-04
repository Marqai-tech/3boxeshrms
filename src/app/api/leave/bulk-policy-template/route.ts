/**
 * GET /api/leave/bulk-policy-template
 *
 * Downloads the Bulk Policy Mapping upload template as a CSV file.
 * The template includes a metadata header at the top:
 *   Report Name: Bulk Policy Mapping Template
 *   Company Name: <dynamically fetched based on the selected company>
 *   Download Date: DD-MM-YYYY
 *
 * The actual column headers and sample data appear below the metadata.
 * The upload parser (/api/leave/bulk-policy-mapping POST) uses
 * parseCSVWithMetadata() from @/lib/csv-metadata to skip the metadata
 * rows, so the additional information does not cause upload failures.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { generateBulkPolicyMappingTemplate } from '@/lib/csv-metadata';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function GET(request: NextRequest) {
  try {
    const db = await getDb(request);
    const scope = await resolveCompanyScope(request);
    if (!scope) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    // Resolve the company name — use the selected company if provided,
    // otherwise the own company from the scope.
    let companyName = '—';
    const companyId = new URL(request.url).searchParams.get('companyId') || scope.companyId;
    if (companyId) {
      try {
        const company = await db.company.findUnique({
          where: { id: companyId },
          select: { name: true },
        }).catch(() => null);
        if (company?.name) companyName = company.name;
      } catch { /* non-fatal */ }
    }

    // Generate the template CSV with the metadata header
    const csvContent = generateBulkPolicyMappingTemplate(companyName);
    const fileBuffer = Buffer.from(csvContent, 'utf-8');

    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        ...corsHeaders(),
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="bulk-policy-mapping-template.csv"`,
      },
    });
  } catch (error) {
    console.error('[bulk-policy-template] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
