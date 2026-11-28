// ─────────────────────────────────────────────────────────────────────────────
// Sample resume generator for the mock.
// Builds a small, valid single-page PDF in the browser (pure ASCII, zero deps)
// so the Candidate Profile can show a real "View Resume" preview + Download,
// exactly like the production app shows the uploaded resume (base64 data URL).
// ─────────────────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function makeResumeDataUrl(
  name: string,
  role: string | null,
  experience: string | null,
  skills: string[],
): string {
  const rows: { text: string; font: "F1" | "F2"; size: number; gap: number }[] = [
    { text: name, font: "F2", size: 18, gap: 30 },
    { text: role ?? "Candidate", font: "F1", size: 11, gap: 26 },
    { text: "", font: "F1", size: 10, gap: 8 },
    { text: "EXPERIENCE", font: "F2", size: 11, gap: 18 },
    {
      text: experience
        ? `${experience} of professional experience with hands-on delivery.`
        : "Experience details available on request.",
      font: "F1",
      size: 10,
      gap: 18,
    },
    { text: "", font: "F1", size: 10, gap: 8 },
    { text: "SKILLS", font: "F2", size: 11, gap: 18 },
    { text: skills.length ? skills.join("   |   ") : "Skills not added", font: "F1", size: 10, gap: 18 },
    { text: "", font: "F1", size: 10, gap: 8 },
    { text: "Contact and references are available in the full resume on request.", font: "F1", size: 9, gap: 0 },
  ];

  let y = 740;
  const parts: string[] = [];
  for (const r of rows) {
    if (r.text) parts.push(`BT /${r.font} ${r.size} Tf 56 ${y} Td (${esc(r.text)}) Tj ET`);
    y -= r.gap;
  }
  const content = parts.join("\n");

  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return `data:application/pdf;base64,${btoa(pdf)}`;
}
