export const MAX_CHARS = 18000;
export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_PAGES = 24;
export async function extractMaterial(file, notes) {
  let pages;
  if (file?.size) {
    if (file.size > MAX_BYTES) throw new Error('Choose a file smaller than 10 MB.');
    if (/\.pdf$/i.test(file.name)) {
      const [pdf, worker] = await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
      pdf.GlobalWorkerOptions.workerSrc = worker.default;
      const task = pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});
      try {
        const doc = await task.promise;
        if (doc.numPages > MAX_PAGES) throw new Error('Choose an excerpt of 24 pages or fewer.');
        pages = [];
        for (let i=1;i<=doc.numPages;i++) {
          const page = await doc.getPage(i);
          const content = await page.getTextContent();
          const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
          if (text) pages.push({ref:`Page ${i}`,text});
        }
        if (!pages.length) throw new Error('No text found. Scanned PDFs need OCR; paste the text instead.');
      } finally { await task.destroy(); }
    } else if (/\.txt$/i.test(file.name)) pages = [{ref:'Text file',text:await file.text()}];
    else throw new Error('Choose a .pdf or .txt file, or paste notes.');
  } else pages = [{ref:'Pasted notes', text:notes}];
  const count = pages.reduce((n,p)=>n+p.text.length,0);
  if (!pages.some(p=>p.text.trim())) throw new Error('Add some academic text before saving.');
  if (count > MAX_CHARS) throw new Error(`This MVP supports up to ${MAX_CHARS.toLocaleString('en')} characters per import. Choose an excerpt; nothing was truncated.`);
  return pages;
}
