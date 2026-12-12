/**
 * Worker Tesseract.js servi par le site (public/tesseract/, copié par
 * scripts/copier-tesseract.mjs) : compatible avec la CSP, qui interdit les
 * workers blob: et les scripts du CDN par défaut de Tesseract. Seules les
 * données de langue viennent du CDN (fetch, autorisé dans connect-src).
 * Import dynamique uniquement (ne pas charger Tesseract dans le bundle initial).
 */
export async function creerWorkerTesseract(langue: string): Promise<import('tesseract.js').Worker> {
  const { createWorker } = await import('tesseract.js');
  return createWorker(langue, 1, {
    workerPath: '/tesseract/worker.min.js',
    corePath: '/tesseract',
    workerBlobURL: false,
  });
}
