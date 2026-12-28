// Interview report helpers shared by the evaluator (right after an interview) and the past report page.
export const SCORE_CATEGORIES = [
  { key: 'technical_knowledge', label: 'Technical Knowledge', description: 'Depth and accuracy of technical answers' },
  { key: 'jd_relevance', label: 'JD Relevance', description: 'How well answers aligned with the role requirements' },
  { key: 'domain_expertise', label: 'Domain Expertise', description: 'Breadth of knowledge in the relevant domain' },
  { key: 'soft_skills', label: 'Soft Skills', description: 'Communication, clarity, and interpersonal signals' },
  { key: 'accomplishments', label: 'Accomplishments', description: 'Quality and impact of cited achievements' },
];

// The server sends overallScore (the mean of the five scores); work it out if it's missing.
export function overallOf(evaluation, overallScore) {
  if (overallScore != null && Number.isFinite(Number(overallScore))) return +Number(overallScore).toFixed(1);
  const values = Object.values(evaluation?.scores || {}).filter((v) => typeof v === 'number');
  if (!values.length) return 0;
  return +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(1);
}

// jsPDF's built-in fonts only cover Latin-1, so swap the common typographic characters and drop the rest.
function pdfText(text) {
  return String(text ?? '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/₹/g, 'Rs ')
    .replace(/[^\t\n\r\x20-\x7E\xA0-\xFF]/g, '?');
}

// Builds and downloads the report as a PDF. jsPDF is only loaded when someone asks for it.
export async function downloadReportPdf({ jobTitle, candidateName, date, evaluation, overallScore, transcript = [] }) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 48;
  const width = doc.internal.pageSize.getWidth() - margin * 2;
  const bottom = doc.internal.pageSize.getHeight() - margin;
  let y = margin;

  const write = (text, { size = 11, bold = false, gap = 4, indent = 0 } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(pdfText(text), width - indent);
    for (const line of lines) {
      if (y + size > bottom) {
        doc.addPage();
        y = margin;
      }
      doc.text(line, margin + indent, y + size);
      y += size * 1.35;
    }
    y += gap;
  };

  write('PlaythingAI interview report', { size: 20, bold: true, gap: 6 });
  write([candidateName, jobTitle].filter(Boolean).join(' - '), { size: 12 });
  if (date) write(new Date(date).toLocaleString('en-IN'), { size: 10, gap: 14 });

  write(`Overall score: ${overallOf(evaluation, overallScore)} / 10`, { size: 14, bold: true, gap: 8 });
  for (const cat of SCORE_CATEGORIES) {
    write(`${cat.label}: ${evaluation?.scores?.[cat.key] ?? '-'} / 10`, { gap: 0 });
  }
  y += 12;

  if (evaluation?.feedback) {
    write('Detailed feedback', { size: 13, bold: true });
    write(evaluation.feedback, { gap: 12 });
  }
  for (const [title, items] of [['Strengths', evaluation?.strengths], ['To improve', evaluation?.improvements]]) {
    if (!items?.length) continue;
    write(title, { size: 13, bold: true });
    items.forEach((item) => write(`- ${item}`, { indent: 8, gap: 2 }));
    y += 10;
  }
  if (transcript.length) {
    write('Transcript', { size: 13, bold: true });
    transcript.forEach((entry) => write(`${entry.role === 'interviewer' ? 'Karma' : 'You'}: ${entry.text}`, { size: 10 }));
  }

  doc.save(`playthingai-report-${new Date(date || Date.now()).toISOString().slice(0, 10)}.pdf`);
}
