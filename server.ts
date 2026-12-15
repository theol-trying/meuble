import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rateLimit, securityHeaders } from './src/server/http.ts';
import { createStore, StorageUnavailableError } from './src/server/storage.ts';
import {
  ApiError,
  assertCredentials,
  createShare,
  deleteWorkspaceProject,
  getShare,
  listWorkspaceProjects,
  upsertWorkspaceProject,
} from './src/server/workspaces.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const store = createStore();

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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render place un proxy devant l'application : req.ip = IP du visiteur
  app.use(securityHeaders(IS_PROD));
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

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Atelier Modul'3D : http://localhost:${PORT} (stockage ${store.mode}${store.durable ? ', durable' : ', non durable'})`);
  });
}

void startServer();
