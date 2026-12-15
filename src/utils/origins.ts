import { config } from '../config';

/** Browser origins allowed to call the API and open realtime connections. */
const STATIC_ORIGINS = [
  'https://hodaltech.online',
  'https://www.hodaltech.online',
  'https://hodaltech.space',
  'https://www.hodaltech.space',
  'https://zebracode.app',
  'https://www.zebracode.app',
  'https://hodalmuheto.zebracode.app',
  'https://hodal-updated-portifolio.vercel.app',
];

const DEV_ORIGINS = ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:5173', 'http://localhost:5174'];

// Preview deployments of the frontend project on Vercel
const PREVIEW_PATTERN = /^https:\/\/hodal-updated-portifolio(-[a-z0-9-]+)?\.vercel\.app$/;

export const isAllowedOrigin = (origin: string): boolean => {
  const allowed = new Set([...STATIC_ORIGINS, config.frontendUrl, ...config.corsOrigins]);
  if (config.env === 'development') DEV_ORIGINS.forEach((o) => allowed.add(o));
  return allowed.has(origin) || PREVIEW_PATTERN.test(origin);
};
