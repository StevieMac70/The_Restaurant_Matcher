declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: { message: 'Use POST to search for restaurants.' } }, 405);
  }

  const apiKey = Deno.env.get('GOOGLE_MAPS_API_KEY');
  if (!apiKey) {
    return jsonResponse({ error: { message: 'Google Places is not configured on the server.' } }, 500);
  }

  let input: { latitude?: number; longitude?: number; radiusKm?: number };
  try {
    input = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Request body must be valid JSON.' } }, 400);
  }

  const { latitude, longitude, radiusKm } = input;
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    typeof radiusKm !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    radiusKm <= 0 ||
    radiusKm > 50
  ) {
    return jsonResponse({ error: { message: 'Location or search distance is invalid.' } }, 400);
  }

  const placesResponse = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.priceLevel,places.googleMapsUri',
    },
    body: JSON.stringify({
      includedTypes: ['restaurant'],
      maxResultCount: 20,
      locationRestriction: {
        circle: {
          center: { latitude, longitude },
          radius: radiusKm * 1000,
        },
      },
    }),
  });

  const placesResult = await placesResponse.json();
  if (!placesResponse.ok) {
    return jsonResponse(
      { error: { message: placesResult.error?.message || 'Google Places search failed.' } },
      placesResponse.status,
    );
  }
  return jsonResponse(placesResult);
});
