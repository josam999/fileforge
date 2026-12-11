// Builds the extra samples the PDF-tools regression needs.
const fs = require('fs');
const { execFileSync } = require('child_process');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

(async () => {
  const dir = 'tests/samples/';
  // 1. owner-password file with an empty user password (same shape as a bought/downloaded scan):
  //    opens without a prompt, but copy/print/modify are off.
  execFileSync('qpdf', ['--encrypt', '', 'owner-secret', '128', '--use-aes=n',
    '--print=none', '--modify=none', '--extract=n', '--',
    dir + 'ar-chrome.pdf', dir + 'protected.pdf']);
  console.log('protected.pdf', fs.statSync(dir + 'protected.pdf').size);

  // 2. a real AcroForm: text field, multiline, checkbox, dropdown, radio.
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([595, 842]);
  const form = doc.getForm();
  pg.drawText('Application form', { x: 60, y: 780, size: 18, font: f });
  const name = form.createTextField('name');
  name.setText('');
  name.addToPage(pg, { x: 60, y: 720, width: 300, height: 24 });
  const notes = form.createTextField('notes');
  notes.enableMultiline();
  notes.addToPage(pg, { x: 60, y: 640, width: 300, height: 60 });
  const agree = form.createCheckBox('agree');
  agree.addToPage(pg, { x: 60, y: 600, width: 18, height: 18 });
  const city = form.createDropdown('city');
  city.addOptions(['Cairo', 'Alexandria', 'Giza']);
  city.addToPage(pg, { x: 60, y: 550, width: 200, height: 22 });
  const plan = form.createRadioGroup('plan');
  plan.addOptionToPage('basic', pg, { x: 60, y: 500, width: 16, height: 16 });
  plan.addOptionToPage('pro', pg, { x: 130, y: 500, width: 16, height: 16 });
  fs.writeFileSync(dir + 'form.pdf', await doc.save());
  console.log('form.pdf', fs.statSync(dir + 'form.pdf').size);

  // 3. a two-page Arabic PDF with an embedded JPEG, for crop/extract/compare later.
  const d2 = await PDFDocument.create();
  const img = await d2.embedJpg(fs.readFileSync(dir + 'photo.jpg'));
  for (let i = 0; i < 2; i++) {
    const p2 = d2.addPage([595, 842]);
    p2.drawText('Page ' + (i + 1), { x: 60, y: 780, size: 16, font: f });
    p2.drawImage(img, { x: 60, y: 400, width: 300, height: 200 });
  }
  fs.writeFileSync(dir + 'ar-img.pdf', await d2.save());
  console.log('ar-img.pdf', fs.statSync(dir + 'ar-img.pdf').size);
})();
