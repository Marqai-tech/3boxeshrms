import { NextRequest, NextResponse } from 'next/server';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { splitAdvertSections, type AdvertSections } from '@/lib/jobAdvert';

/**
 * POST /api/recruitment/parse-advert-file — "Upload document" for the Post
 * Jobs flow. Accepts .docx / .pdf / .txt, extracts the text with the shared
 * resume-parser extractors (mammoth / unpdf) and maps the content onto the
 * company JD headings (About the company / Role Review / What you will do /
 * Basic qualifications / Preferred Qualifications / Our commitment to you).
 * The HR then edits the sections in the advert editor.
 */
export async function POST(request: NextRequest) {
  const token = getTokenFromHeaders(request);
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const decoded = await verifyToken(token);
  if (!decoded) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart/form-data with a file field' }, { status: 400 });
  }
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
  }
  if (file.size > 10 * 1024 * 1024) {
    return NextResponse.json({ error: 'File too large (max 10 MB)' }, { status: 400 });
  }

  const name = (file.name || '').toLowerCase();
  const buffer = Buffer.from(await file.arrayBuffer());
  let text = '';
  try {
    if (name.endsWith('.docx')) {
      const { extractTextFromDocx } = await import('@/lib/resume-parser');
      text = await extractTextFromDocx(buffer);
    } else if (name.endsWith('.pdf')) {
      const { extractTextFromPdf } = await import('@/lib/resume-parser');
      text = await extractTextFromPdf(buffer);
    } else if (name.endsWith('.txt') || name.endsWith('.md') || name.endsWith('.rtf')) {
      text = buffer.toString('utf8');
    } else if (name.endsWith('.doc')) {
      return NextResponse.json({ error: 'Legacy .doc is not supported — save as .docx or paste the text' }, { status: 400 });
    } else {
      // Unknown extension — try plain text as a last resort
      text = buffer.toString('utf8').replace(/[^\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]/g, '');
    }
  } catch (err) {
    return NextResponse.json({ error: `Could not read the file: ${err instanceof Error ? err.message.slice(0, 120) : 'parse error'}` }, { status: 400 });
  }

  if (!text.trim()) {
    return NextResponse.json({ error: 'No readable text found in the file' }, { status: 400 });
  }

  const sections: AdvertSections = splitAdvertSections(text);
  const filled = Object.values(sections).filter((v) => v && v.trim()).length;
  if (filled === 0) {
    // No headings matched — put the raw text into "About the company" so the
    // HR can re-organise it in the editor rather than losing the upload.
    sections.about = text.trim().slice(0, 4000);
  }

  return NextResponse.json({ sections, filled, source: 'upload' });
}
