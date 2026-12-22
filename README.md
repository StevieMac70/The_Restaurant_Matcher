# Restaurant Matcher

Restaurant Matcher helps a group choose where to eat. Browse restaurants near you, set a search distance, swipe left to vote yes or right to pass, and share votes with a dinner group of up to eight people.

## Run the app

Requirements: Node.js.

```sh
npm install
npm run web
```

This opens the website in your browser. To run the native app, use `npm start` and scan the QR code with Expo Go. `npm run typecheck` checks TypeScript.

## Build and publish the website

```sh
npm run build:web
```

Expo exports the production website to `dist/`. Deploy that folder to a static web host such as Netlify, Vercel, or GitHub Pages. Configure your production domain in Supabase **Authentication → URL Configuration** before enabling Google sign-in on the deployed site.

Without Supabase credentials, Discover shows sample restaurants and account/group flows remain unavailable. Copy `.env.example` to `.env` and configure:

- `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`: credentials from your Supabase project. These public client values are bundled into the app; never put a service-role key here.

Location is requested only when searching; it is not stored by this app. Restaurant directions open Google Maps. The Google API key stays on the server and is not bundled in the mobile app.

## Supabase setup

1. Create a Supabase project and enable email/password authentication.
2. Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor. It creates user profiles, groups, memberships, votes, row-level security policies, and database functions for creating/joining groups. Group membership is capped at eight people.
3. In Supabase **Authentication → Providers**, enable Google and add your Google OAuth client ID and client secret. Create a Google **Web application** OAuth client in Google Cloud. Add the callback URL shown by Supabase (usually `https://<project-ref>.supabase.co/auth/v1/callback`) to its authorized redirect URIs.
4. In Supabase **Authentication → URL Configuration**, add these app redirect URLs:

   - `restaurantmatcher://auth/callback` for iOS and Android.
   - `http://localhost:8081/auth/callback` for local web development. Add your production web origin/callback here when deployed.

   Build and run a development build for native Google sign-in; Expo Go does not support custom-scheme OAuth callbacks.
5. Enable Places API (New) in Google Maps Platform, then set the Google key as a Supabase Edge Function secret and deploy the search function:

   ```sh
   supabase login
   supabase link --project-ref your_project_ref
   supabase secrets set GOOGLE_MAPS_API_KEY=your_google_maps_key
   supabase functions deploy nearby-restaurants
   ```

6. Add the Supabase project URL and anon key to `.env`, then restart Expo.

Restrict the Google key to Places API (New) and configure usage quotas/billing in Google Cloud. The edge function avoids shipping that key in the app.

This is an initial cross-platform MVP. Group voting is persisted and shared through Supabase; live vote updates and a final consensus flow are not included yet.
