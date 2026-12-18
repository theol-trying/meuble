import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { apiCors, parseCorsOrigins, rateLimit, securityHeaders } from './http.ts';
import { StorageUnavailableError, type KvStore } from './storage.ts';
import {
  ApiError,
  assertCredentials,
  createShare,
  deleteWorkspaceProject,
  getShare,
  listWorkspaceProjects,
  upsertWorkspaceProject,
} from './workspaces.ts';

export interface AppOptions {
  store: KvStore;
  /** Production : fichiers de `distPath` servis tels quels, CSP stricte. Sinon : Vite en middleware. */
  isProd: boolean;
  distPath: string;
  /** Origines autorisées à appeler l'API depuis un autre site (site statique) ; défaut : variable CORS_ORIGINS. */
  corsOrigins?: readonly string[];
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** Enrobe une route asynchrone : erreurs métier → leur code HTTP, stockage en panne → 503. */
const route = (handler: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res).catch((err: unknown) => {
    if (err instanceof ApiError) {
      res.status(err.status).json({ error: err.message });
    } else if (err instanceof StorageUnavailableError) {
      console.error('[stockage]', err.message);
      res.status(503).json({ error: 'Stockage serveur momentanément indisponible' });
    } else {
      next(err);
    }
  });
};

const workspaceKey = (req: Request) => req.get('x-workspace-key');

export async function createApp(options: AppOptions): Promise<Express> {
  const { store, isProd, distPath } = options;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render place un proxy devant l'application : req.ip = IP du visiteur
  app.use(securityHeaders(isProd));
  // Avant tout le reste de /api : les erreurs (413, 429…) restent lisibles par le site statique.
  app.use('/api', apiCors(options.corsOrigins ?? parseCorsOrigins(process.env.CORS_ORIGINS)));
  app.use('/api', express.json({ limit: '300kb' }));

  const readLimiter = rateLimit(60_000, 120);
  const writeLimiter = rateLimit(60_000, 40);
  const shareLimiter = rateLimit(10 * 60_000, 30);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'atelier-modul-3d',
      storage: store.mode,
      durable: store.durable,
      timestamp: new Date().toISOString(),
    });
  });

  app.get(
    '/api/workspaces/:workspaceId/projects',
    readLimiter,
    route(async (req, res) => {
      const { workspaceId, key } = assertCredentials(req.params.workspaceId, workspaceKey(req));
      res.json({ projects: await listWorkspaceProjects(store, workspaceId, key) });
    }),
  );

  app.put(
    '/api/workspaces/:workspaceId/projects/:projectId',
    writeLimiter,
    route(async (req, res) => {
      const { workspaceId, key } = assertCredentials(req.params.workspaceId, workspaceKey(req));
      const project = req.body?.project;
      if (!project || project.id !== req.params.projectId) throw new ApiError(400, 'Projet invalide');
      res.json({ project: await upsertWorkspaceProject(store, workspaceId, key, project) });
    }),
  );

  app.delete(
    '/api/workspaces/:workspaceId/projects/:projectId',
    writeLimiter,
    route(async (req, res) => {
      const { workspaceId, key } = assertCredentials(req.params.workspaceId, workspaceKey(req));
      res.json({ deleted: await deleteWorkspaceProject(store, workspaceId, key, req.params.projectId) });
    }),
  );

  app.post(
    '/api/shares',
    shareLimiter,
    route(async (req, res) => {
      if (!store.durable) throw new ApiError(503, 'Partage court indisponible : stockage serveur non durable');
      res.json({ snapshot: await createShare(store, req.body) });
    }),
  );

  app.get(
    '/api/shares/:shareId',
    readLimiter,
    route(async (req, res) => {
      const snapshot = await getShare(store, req.params.shareId);
      if (!snapshot) throw new ApiError(404, 'Lien de partage introuvable ou expiré');
      res.json({ snapshot });
    }),
  );

  // Toute autre route /api : vraie 404 JSON (et non la page d'accueil).
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Route API inconnue' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    if (!fs.existsSync(distPath)) {
      console.warn(`Attention : dossier de production introuvable (${distPath}). Lancez « npm run build ».`);
    }
    // Fichiers versionnés par Vite (nom avec empreinte) : cache navigateur d'un an.
    app.use('/assets', express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(distPath, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Dernier filet : jamais de pile d'erreur renvoyée au visiteur.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status: unknown }).status) : 500;
    if (status >= 500) console.error('[serveur]', err);
    res.status(Number.isInteger(status) && status >= 400 && status < 600 ? status : 500).json({
      error: status === 413 ? 'Requête trop volumineuse' : status === 400 ? 'Requête invalide' : 'Erreur serveur',
    });
  });

  return app;
}
