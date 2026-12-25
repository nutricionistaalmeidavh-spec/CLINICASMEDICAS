/** PDF simples e legível, com cabeçalho da clínica, assinatura e número de página. */
import PDFDocument from 'pdfkit';
export function renderPdf({ clinic, title, body, issuedAt, signer = '', registry = '', signLine = signer, prepare }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 64, left: 62, right: 62 }, bufferPages: true, info: { Title: title, Author: clinic.clinicName || 'ArtiSys Clínica' } }), out = [];
    doc.on('data', c => out.push(c)).on('end', () => resolve(Buffer.concat(out))).on('error', reject);
    // As fontes padrão do PDF cobrem o português; o que ficar de fora vira "?" em vez de sumir calado.
    const clean = s => String(s).normalize('NFC').replace(/\r/g, '').replace(/\t/g, '    ').replace(/[^\n\x20-\xff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]/g, '?');
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#04716c').text(clean(clinic.clinicName || ' '));
    doc.font('Helvetica').fontSize(9).fillColor('#555').text(clean([clinic.address, clinic.city, clinic.phone, clinic.cnpj && `CNPJ ${clinic.cnpj}`].filter(Boolean).join('  ·  ') || ' '));
    doc.moveDown(0.6).strokeColor('#c9d3cc').lineWidth(0.8).moveTo(62, doc.y).lineTo(533, doc.y).stroke().moveDown(1.4);
    doc.font('Helvetica-Bold').fontSize(14).fillColor('#111').text(clean(title), { align: 'center' }).moveDown(1.2);
    doc.font('Helvetica').fontSize(11).text(clean(body), { lineGap: 3 });
    if (signLine) {
      if (doc.y > 660) doc.addPage();
      doc.moveDown(4).strokeColor('#444').lineWidth(0.7).moveTo(180, doc.y).lineTo(415, doc.y).stroke().moveDown(0.4);
      doc.fontSize(10).text(clean(signLine), 62, doc.y, { align: 'center', width: 471 });
      if (registry) doc.text(clean(registry), { align: 'center', width: 471 });
    }
    const { start, count } = doc.bufferedPageRange(), when = issuedAt ? `${issuedAt.slice(0, 10).split('-').reverse().join('/')} ${issuedAt.slice(11, 16)}` : '';
    for (let i = start; i < start + count; i += 1) {
      doc.switchToPage(i); doc.page.margins.bottom = 0;
      doc.fontSize(8).fillColor('#777').text(`Emitido em ${when}   ·   Página ${i + 1} de ${count}`, 62, 805, { align: 'center', width: 471, lineBreak: false });
    }
    prepare?.(doc);
    doc.end();
  });
}
