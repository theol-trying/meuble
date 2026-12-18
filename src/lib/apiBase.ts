// Adresse de l'API : même origine par défaut, ou serveur distinct quand l'application est servie par
// un site statique (variable de build VITE_API_URL). Sur l'offre gratuite de Render, le serveur s'endort :
// le premier appel attend 30 à 50 s (ou reçoit un 502 / 503) le temps du réveil, d'où les réessais.

/** Base de l'API sans barre finale ; '' (même origine) si la valeur n'est pas une adresse http(s). */
export function normalizeApiBase(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const base = raw.trim().replace(/\/+$/, '');
  return /^https?:\/\/[^/\s]+(\/\S*)?$/i.test(base) ? base : '';
}

export const joinApiUrl = (base: string, path: string): string => `${base}${path.startsWith('/') ? path : `/${path}`}`;

// `?.` : hors de Vite (tests node), import.meta.env n'existe pas.
const API_BASE = normalizeApiBase(import.meta.env?.VITE_API_URL);

/** Adresse complète d'une route de l'API, ex. apiUrl('/api/health'). */
export const apiUrl = (path: string): string => joinApiUrl(API_BASE, path);

/** Réponses du proxy pendant le réveil (ou stockage momentanément indisponible) : on réessaie. */
export const WAKE_RETRY_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);

/**
 * Réponse qui ne vient pas encore de l'API : code de réveil, ou page HTML (page d'attente de l'hébergeur,
 * page de l'application) là où l'API répond toujours en JSON.
 */
export const isWakingResponse = (res: Response): boolean =>
  WAKE_RETRY_STATUSES.has(res.status) || !/json/i.test(res.headers.get('content-type') ?? '');

/** Serveur toujours injoignable à la fin du délai accordé. */
export class ServerUnreachableError extends Error {
  constructor() {
    super('Serveur injoignable');
    this.name = 'ServerUnreachableError';
  }
}

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

/** Attente avant le n-ième réessai (1, 2, 4, 8 puis 15 s). */
export const retryDelayMs = (retry: number): number =>
  RETRY_DELAYS_MS[Math.min(Math.max(retry, 1), RETRY_DELAYS_MS.length) - 1];

export interface WakeRetryOptions {
  /** Durée totale accordée, essais et attentes compris (ms). */
  budgetMs: number;
  /** Annulation par l'appelant (l'erreur levée est alors une AbortError). */
  signal?: AbortSignal;
  /** Prévenu avant chaque réessai (1 = premier) : le serveur est sans doute en train de se réveiller. */
  onRetry?: (retry: number) => void;
  // Points d'injection pour les tests.
  fetchImpl?: typeof fetch;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

const abortError = () => new DOMException('Requête annulée', 'AbortError');

function defaultWait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * fetch de l'API qui laisse au serveur le temps de se réveiller : sur erreur réseau, réponse 502 / 503 / 504
 * ou réponse non JSON (voir isWakingResponse), nouvel essai après un délai croissant tant que `budgetMs`
 * n'est pas écoulé. Chaque essai est borné par le temps restant (le proxy retient la requête pendant le
 * réveil). Au bout du délai : la dernière réponse reçue, ou ServerUnreachableError si aucune.
 * N'utiliser que pour des requêtes rejouables.
 */
export async function fetchWithWakeRetry(url: string, init: RequestInit, options: WakeRetryOptions): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const wait = options.wait ?? defaultWait;
  const now = options.now ?? Date.now;
  const { signal } = options;
  const deadline = now() + options.budgetMs;

  for (let retry = 1; ; retry++) {
    if (signal?.aborted) throw abortError();
    const attempt = new AbortController();
    const timer = setTimeout(() => attempt.abort(), Math.max(deadline - now(), 1));
    const onAbort = () => attempt.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    let response: Response | null = null;
    try {
      response = await fetchImpl(url, { ...init, signal: attempt.signal });
    } catch {
      if (signal?.aborted) throw abortError();
      // Erreur réseau, CORS ou délai dépassé : traité comme un serveur endormi.
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (response && !isWakingResponse(response)) return response;

    const delay = retryDelayMs(retry);
    if (now() + delay >= deadline) {
      if (response) return response;
      throw new ServerUnreachableError();
    }
    response?.body?.cancel().catch(() => undefined);
    options.onRetry?.(retry);
    await wait(delay, signal);
  }
}
