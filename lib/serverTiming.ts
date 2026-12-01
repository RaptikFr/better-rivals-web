// En-tête `Server-Timing` sur les routes API appelées par le relais : durée
// totale du handler côté serveur (hors réseau client). Visible dans les DevTools
// du navigateur et lisible par le relais (journal de latence) — sert à mesurer
// l'effet de la région Vercel (dub1, proche de Supabase eu-west-1) et à repérer
// une route qui dérive. Ne couvre pas le travail différé en `after()`.

export function avecServerTiming<A extends unknown[]>(
  handler: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const t0 = performance.now();
    const res = await handler(...args);
    try {
      res.headers.set('Server-Timing', `app;dur=${(performance.now() - t0).toFixed(1)}`);
    } catch { /* en-têtes immuables (rare) : la mesure est un bonus */ }
    return res;
  };
}
