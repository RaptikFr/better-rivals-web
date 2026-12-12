import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/rate-limit';
import { getCarteCircuit } from '@/lib/trackGeometry';
import { detecterVirages } from '@/lib/circuitGeometry';
import { viragesDuTour } from '@/lib/coachVirages';

export const dynamic = 'force-dynamic';

// GET /api/virages?track_id= — virages d'une épreuve, détectés sur son tracé,
// en FRACTIONS du tour (+ zone d'analyse freinage → sortie). Lu par le coach
// par virage du relais (≥ v1.4.0), qui les applique au compteur de distance de
// la télémétrie (fractions justes malgré son sous-comptage). Public : le tracé
// est déjà dessiné sur les pages circuit. 204 si le tracé n'est pas capturé.
export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'virages', 60, 60_000);
  if (limited) return limited;

  const trackId = parseInt(request.nextUrl.searchParams.get('track_id') ?? '', 10);
  if (!Number.isFinite(trackId)) {
    return NextResponse.json({ error: 'track_id manquant.' }, { status: 400 });
  }
  try {
    const carte = await getCarteCircuit(trackId);
    if (!carte) return new NextResponse(null, { status: 204 });
    const virages = viragesDuTour(detecterVirages(carte), carte.longueurM);
    if (virages.length === 0) return new NextResponse(null, { status: 204 });
    return NextResponse.json(
      { longueur_m: Math.round(carte.longueurM), virages },
      { status: 200, headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600' } },
    );
  } catch {
    return NextResponse.json({ error: 'Erreur interne du serveur.' }, { status: 500 });
  }
}
