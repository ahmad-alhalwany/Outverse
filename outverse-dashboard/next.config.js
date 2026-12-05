// Derive a remotePatterns entry for the actual media host from the same env
// var the CSP already reads (NEXT_PUBLIC_API_URL) — this is what was missing:
// only localhost/127.0.0.1 were whitelisted, so next/image couldn't load any
// real uploaded media in production and every usage had to pass `unoptimized`.
// Recomputes automatically whenever that env var changes (temporary nip.io
// host now, api.cosonova.com later) — no second code change needed then.
function apiMediaRemotePattern() {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || '';
  try {
    const parsed = new URL(apiUrl);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return null;
    return {
      protocol: parsed.protocol.replace(':', ''),
      hostname: parsed.hostname,
      port: parsed.port || '',
      pathname: '/media/**',
    };
  } catch {
    return null;
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  swcMinify: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  experimental: {
    optimizePackageImports: [
      '@heroicons/react/24/outline',
      '@heroicons/react/24/solid',
      'framer-motion',
      'recharts',
      'leaflet',
      'react-leaflet',
      '@emoji-mart/data',
      '@emoji-mart/react',
    ],
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },
  async headers() {
    const isDev = process.env.NODE_ENV !== 'production';
    // Local dev needs the Django backend + its WebSocket endpoint, which
    // production's CSP deliberately excludes (only cosonova.com is trusted
    // there). Never widen this for production builds.
    const devConnectSrc = isDev
      ? ' http://localhost:8000 http://127.0.0.1:8000 ws://localhost:8000 ws://127.0.0.1:8000'
      : '';
    // Local media is served over http://localhost:8000 — `https:` alone does
    // not cover that, so img-src must allow the Django origin in development.
    const imgSrc = isDev
      ? "img-src 'self' data: https: blob: http://localhost:8000 http://127.0.0.1:8000"
      : "img-src 'self' data: https: blob:";
    const mediaSrc = isDev
      ? "media-src 'self' blob: http://localhost:8000 http://127.0.0.1:8000 https:"
      : "media-src 'self' blob: https:";
    // The actual backend origin (NEXT_PUBLIC_API_URL) must always be allowed,
    // whatever it currently points at — a temporary IP/nip.io host during
    // early deployment, or the real api.cosonova.com domain later — so this
    // never needs another code change when the backend's address changes.
    const apiOrigin = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
    const apiWsOrigin = apiOrigin.replace(/^http/, 'ws');
    const connectSrc = [
      "connect-src 'self'",
      apiOrigin,
      apiWsOrigin,
      'https://api.cosonova.com',
      'https://cosonova.com',
      'https://fonts.googleapis.com',
      'https://fonts.gstatic.com',
      'https://www.google-analytics.com',
      'https://accounts.google.com',
      'https://nominatim.openstreetmap.org',
      'wss://*.cosonova.com',
      devConnectSrc.trim(),
    ].filter(Boolean).join(' ');
    const scriptSrc =
      "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com https://www.googletagmanager.com https://accounts.google.com";
    const frameSrc = "frame-src 'self' https://accounts.google.com";
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
                      key: 'Content-Security-Policy',
                      value: [
                        "default-src 'self'",
                        scriptSrc,
                        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
                        imgSrc,
                        mediaSrc,
                        "font-src 'self' https://fonts.gstatic.com https://fonts.googleapis.com data:",
                        connectSrc,
                        frameSrc,
                        "object-src 'none'",
                        "base-uri 'self'",
                        "form-action 'self'",
                      ].join('; '),
                    },
                    {
                      key: 'Content-Security-Policy-Report-Only',
                      value: [
                        "default-src 'self'",
                        scriptSrc,
                        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
                        imgSrc,
                        mediaSrc,
                        "font-src 'self' https://fonts.gstatic.com https://fonts.googleapis.com data:",
                        connectSrc,
                        frameSrc,
                        "object-src 'none'",
                        "base-uri 'self'",
                        "form-action 'self'",
                        "report-uri /api/csp-report",
                      ].join('; '),
                    },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: '/favicon.ico', destination: '/cosonova-icon.svg', permanent: false },
      { source: '/outverse-icon.svg', destination: '/cosonova-icon.svg', permanent: false },
    ];
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    remotePatterns: [
      { protocol: 'http', hostname: '127.0.0.1', port: '8000', pathname: '/media/**' },
      { protocol: 'http', hostname: 'localhost', port: '8000', pathname: '/media/**' },
      { protocol: 'https', hostname: 'randomuser.me', pathname: '/api/portraits/**' },
      // Cloudflare R2 (production media storage) — signed URLs look like
      // https://<account_id>.r2.cloudflarestorage.com/<bucket>/<key>?X-Amz-...,
      // a different host+path shape than Django's own /media/**, so the
      // apiMediaRemotePattern() below doesn't cover it.
      { protocol: 'https', hostname: '3cc06d9093c957817bc5551055c28286.r2.cloudflarestorage.com', pathname: '/**' },
      ...(apiMediaRemotePattern() ? [apiMediaRemotePattern()] : []),
    ],
  },
};

const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
});

const withPWA = require('next-pwa')({
  dest: 'public',
  register: true,
  skipWaiting: true,
  disable: process.env.NODE_ENV === 'development',
  runtimeCaching: [
    { urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i, handler: 'CacheFirst', options: { cacheName: 'google-fonts', expiration: { maxEntries: 4, maxAgeSeconds: 365 * 24 * 60 * 60 } } },
    { urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i, handler: 'CacheFirst', options: { cacheName: 'google-fonts-static', expiration: { maxEntries: 4, maxAgeSeconds: 365 * 24 * 60 * 60 } } },
    { urlPattern: /\.(?:png|jpg|jpeg|svg|webp|avif|gif)$/i, handler: 'CacheFirst', options: { cacheName: 'images', expiration: { maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60 } } },
    { urlPattern: /\.(?:js|css)$/i, handler: 'StaleWhileRevalidate', options: { cacheName: 'static-resources', expiration: { maxEntries: 100, maxAgeSeconds: 30 * 24 * 60 * 60 } } },
    { urlPattern: ({ url }) => url.pathname.startsWith('/api/'), handler: 'NetworkFirst', options: { cacheName: 'api-cache', expiration: { maxEntries: 50, maxAgeSeconds: 5 * 60 }, networkTimeoutSeconds: 10 } },
  ],
});

module.exports = withBundleAnalyzer(withPWA(nextConfig));