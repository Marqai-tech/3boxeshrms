import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { generateBrandedPdfForOffer } from '@/lib/offer-branded-pdf';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

/**
 * POST /api/offers/[id]/generate-branded-pdf
 *
 * Generates a real application/pdf file using jsPDF with:
 *   - Company logo (if branding.logo exists — embedded as image)
 *   - Header: company name, address, contact
 *   - Body: offer letter content (rendered from the template attached to the
 *     offer, or a default letter body when no template is attached)
 *   - Footer: legal notice + page number
 *   - Branded colors (primary/secondary from branding.colors)
 *
 * Returns: { pdfUrl (data URL), generatedAt, templateId, brandingVersion }
 *
 * On lock: once an offer is sent or accepted, this endpoint refuses to
 * regenerate — caller must create a new offer version instead.
 *
 * 2026-11: generation logic moved to src/lib/offer-branded-pdf.ts so the
 * send endpoint can auto-generate the same letter when the user clicks
 * "Send Offer" without a prior PDF — closing the "No PDF or offer letter
 * attached" dead end.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const HR_ROLES = ['super_admin', 'tenant_admin', 'admin', 'hr_admin', 'company_hr_admin'];
    if (!HR_ROLES.includes((decoded as any).role || '')) {
      return NextResponse.json({ error: 'Only HR/Admin can generate PDFs' }, { status: 403, headers: corsHeaders() });
    }

    const tenantId = (decoded as any).tenantId as string;
    const { id: offerId } = await params;

    // 1. Load offer
    const offerRows = await db.$queryRawUnsafe(
      `SELECT * FROM "Offer" WHERE "id" = $1 LIMIT 1`,
      offerId,
    ).catch(() => []) as any[];
    if (offerRows.length === 0) {
      return NextResponse.json({ error: 'Offer not found' }, { status: 404, headers: corsHeaders() });
    }
    const offer = offerRows[0];

    // Lock check — once sent or accepted, refuse to regenerate
    if (['sent', 'accepted'].includes(offer.status)) {
      return NextResponse.json({
        error: `Cannot regenerate PDF — offer is already ${offer.status}. Create a new offer version if changes are required.`,
        code: 'OFFER_LOCKED',
      }, { status: 409, headers: corsHeaders() });
    }

    // 2. Generate + persist via the shared builder
    const result = await generateBrandedPdfForOffer(db, tenantId, offer);

    // 3. Audit log
    try {
      await db.auditLog.create({
        data: {
          userId: (decoded as any).userId,
          action: 'OFFER_PDF_GENERATED',
          module: 'offers',
          details: `Generated branded PDF for offer ${offerId} — tenant=${tenantId}, template=${result.templateId || 'default'}, branding v${result.brandingVersion}`,
        },
      });
    } catch { /* audit log must never fail the business action */ }

    return NextResponse.json({
      success: true,
      offerId,
      pdfUrl: result.pdfDataUrl,
      generatedAt: new Date().toISOString(),
      templateId: result.templateId,
      templateName: result.templateName,
      templateVersion: result.templateId ? '1.0' : null,
      brandingVersion: result.brandingVersion,
      pageCount: result.pageCount,
      locked: false,
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Generate branded PDF error:', error);
    return NextResponse.json({
      error: 'Internal server error',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500, headers: corsHeaders() });
  }
}
