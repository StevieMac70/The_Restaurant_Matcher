import * as Location from 'expo-location';
import { supabase } from './supabase';

export type Restaurant = {
  id: string;
  name: string;
  address: string;
  rating?: number;
  ratingCount?: number;
  priceLevel?: string;
  distanceKm: number;
  latitude: number;
  longitude: number;
  mapsUri?: string;
};

type NearbySearchResponse = {
  places?: Array<{
    id: string;
    displayName?: { text: string };
    formattedAddress?: string;
    location?: { latitude: number; longitude: number };
    rating?: number;
    userRatingCount?: number;
    priceLevel?: string;
    googleMapsUri?: string;
  }>;
  error?: { message?: string };
};

const demoRestaurants: Restaurant[] = [
  {
    id: 'demo-pasta',
    name: 'Little Olive Trattoria',
    address: 'A cozy neighborhood Italian spot',
    rating: 4.7,
    ratingCount: 328,
    priceLevel: '$$',
    distanceKm: 1.2,
    latitude: 40.7128,
    longitude: -74.006,
  },
  {
    id: 'demo-taco',
    name: 'Calle Verde Taqueria',
    address: 'Fresh tacos, bowls, and house-made salsa',
    rating: 4.5,
    ratingCount: 214,
    priceLevel: '$',
    distanceKm: 2.4,
    latitude: 40.7138,
    longitude: -74.008,
  },
  {
    id: 'demo-noodle',
    name: 'Juniper & Ginger',
    address: 'Noodles, dumplings, and comforting soups',
    rating: 4.8,
    ratingCount: 491,
    priceLevel: '$$',
    distanceKm: 3.1,
    latitude: 40.7118,
    longitude: -74.002,
  },
];

const priceLevels: Record<string, string> = {
  PRICE_LEVEL_FREE: 'Free',
  PRICE_LEVEL_INEXPENSIVE: '$',
  PRICE_LEVEL_MODERATE: '$$',
  PRICE_LEVEL_EXPENSIVE: '$$$',
  PRICE_LEVEL_VERY_EXPENSIVE: '$$$$',
};

function distanceBetweenKm(
  start: { latitude: number; longitude: number },
  end: { latitude: number; longitude: number },
) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(end.latitude - start.latitude);
  const longitudeDelta = radians(end.longitude - start.longitude);
  const value =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(start.latitude)) *
      Math.cos(radians(end.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;

  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export async function findNearbyRestaurants(radiusKm: number): Promise<Restaurant[]> {
  if (!supabase) return demoRestaurants.filter((place) => place.distanceKm <= radiusKm);

  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') {
    throw new Error('Allow location access to find restaurants near you.');
  }

  const position = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  });
  const origin = {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
  };
  const { data, error } = await supabase.functions.invoke<NearbySearchResponse>(
    'nearby-restaurants',
    {
      body: {
        latitude: origin.latitude,
        longitude: origin.longitude,
        radiusKm,
      },
    },
  );
  if (error) {
    const context = error.context;
    if (context instanceof Response) {
      const responseBody = (await context.json()) as { error?: { message?: string } };
      throw new Error(responseBody.error?.message || error.message);
    }
    throw new Error(error.message || 'Google Places could not find restaurants.');
  }
  if (!data) throw new Error('Google Places returned an empty response.');

  return (data.places || [])
    .filter((place) => place.location && place.displayName?.text)
    .map((place) => ({
      id: place.id,
      name: place.displayName!.text,
      address: place.formattedAddress || 'Address unavailable',
      rating: place.rating,
      ratingCount: place.userRatingCount,
      priceLevel: place.priceLevel ? priceLevels[place.priceLevel] : undefined,
      distanceKm: distanceBetweenKm(origin, place.location!),
      latitude: place.location!.latitude,
      longitude: place.location!.longitude,
      mapsUri: place.googleMapsUri,
    }))
    .sort((first, second) => first.distanceKm - second.distanceKm);
}

export function getDirectionsUrl(restaurant: Restaurant) {
  const destination = encodeURIComponent(`${restaurant.name}, ${restaurant.address}`);
  const placeId = restaurant.id.startsWith('demo-')
    ? ''
    : `&destination_place_id=${encodeURIComponent(restaurant.id)}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${destination}${placeId}&travelmode=driving`;
}
