import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildCutList, calculateProjectCost, computeStructuralChecks, validateConstraints } from './src/core/engine.ts';
import type { AtelierUserProfile, FurnitureConfig, SavedProject, SupplierId } from './src/core/types.ts';
import {
  createShareSnapshot,
  deleteProjectById,
  getShareSnapshot,
  getStorageMode,
  listProfiles,
  listProjects,
  upsertProfile,
  upsertProject,
} from './src/server/projectStore.ts';
import {
  applyMerchantCsvFeed,
  enqueueSupplierRefreshJob,
  getRefreshJob,
  getStoresForPostalCode,
  getSuppliersData,
} from './src/server/supplierService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'atelier-modul-3d',
      storage: getStorageMode(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/suppliers/prices', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const postalCode = typeof req.query.postalCode === 'string' ? req.query.postalCode : '75013';
      const data = await getSuppliersData(refresh, postalCode);
      const stores = getStoresForPostalCode(postalCode);
      res.json({ ...data, stores });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur récupération tarifs';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/suppliers/stores', (req, res) => {
    const postalCode = typeof req.query.postalCode === 'string' ? req.query.postalCode : '75013';
    res.json(getStoresForPostalCode(postalCode));
  });

  app.post('/api/suppliers/queue-refresh', (req, res) => {
    const postalCode = typeof req.body?.postalCode === 'string' ? req.body.postalCode : '75013';
    const storeId = typeof req.body?.storeId === 'string' ? req.body.storeId : undefined;
    const job = enqueueSupplierRefreshJob(postalCode, storeId);
    res.status(202).json(job);
  });

  app.get('/api/suppliers/queue-status/:jobId', (req, res) => {
    const job = getRefreshJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job introuvable' });
      return;
    }
    res.json(job);
  });

  app.post('/api/suppliers/import-feed', async (req, res) => {
    const supplierId = req.body?.supplierId as SupplierId | undefined;
    const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
    const postalCode = typeof req.body?.postalCode === 'string' ? req.body.postalCode : '75013';
    if (!supplierId || !csvText) {
      res.status(400).json({ error: 'supplierId et csvText requis' });
      return;
    }
    const result = applyMerchantCsvFeed(supplierId, csvText);
    const updatedData = await getSuppliersData(false, postalCode);
    const stores = getStoresForPostalCode(postalCode);
    res.json({ ...result, data: { ...updatedData, stores } });
  });

  app.get('/api/profiles', async (_req, res) => {
    try {
      const profiles = await listProfiles();
      res.json({ profiles, storage: getStorageMode() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur lecture profils';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/profiles', async (req, res) => {
    try {
      const profile = req.body?.profile as AtelierUserProfile | undefined;
      if (!profile || !profile.id || !profile.displayName) {
        res.status(400).json({ error: 'Profil invalide' });
        return;
      }
      const saved = await upsertProfile(profile);
      res.json({ profile: saved, storage: getStorageMode() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur sauvegarde profil';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/projects', async (req, res) => {
    try {
      const ownerId = typeof req.query.ownerId === 'string' ? req.query.ownerId : undefined;
      const projects = await listProjects(ownerId);
      res.json({ projects, storage: getStorageMode() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur lecture projets';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/projects', async (req, res) => {
    try {
      const project = req.body?.project as SavedProject | undefined;
      if (!project || !project.id || !project.config || !Array.isArray(project.config.modules)) {
        res.status(400).json({ error: 'Projet invalide' });
        return;
      }
      const saved = await upsertProject(project);
      res.json({ project: saved, storage: getStorageMode() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur sauvegarde projet';
      res.status(500).json({ error: message });
    }
  });

  app.delete('/api/projects/:id', async (req, res) => {
    try {
      const deleted = await deleteProjectById(req.params.id);
      res.json({ deleted });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur suppression projet';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/shares', async (req, res) => {
    try {
      const { title, authorName, config, roomContext } = req.body ?? {};
      if (!config || !Array.isArray(config.modules)) {
        res.status(400).json({ error: 'Configuration partage invalide' });
        return;
      }
      const snapshot = await createShareSnapshot({
        title: typeof title === 'string' && title.trim() ? title.trim() : config.projectName || 'Projet partagé',
        authorName: typeof authorName === 'string' && authorName.trim() ? authorName.trim() : 'Atelier Modul’3D',
        config,
        roomContext,
      });
      res.json({ snapshot });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur création lien partage';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/shares/:shareId', async (req, res) => {
    try {
      const snap = await getShareSnapshot(req.params.shareId);
      if (!snap) {
        res.status(404).json({ error: 'Lien de partage introuvable' });
        return;
      }
      res.json({ snapshot: snap });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur récupération partage';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/estimate', async (req, res) => {
    try {
      const config = req.body?.config as FurnitureConfig | undefined;
      if (!config || !Array.isArray(config.modules)) {
        res.status(400).json({ error: 'Configuration meuble invalide.' });
        return;
      }

      const data = await getSuppliersData(false);
      const cutList = buildCutList(config);
      const structuralChecks = computeStructuralChecks(config);
      const violations = validateConstraints(config);

      const comparisons = (Object.keys(data.suppliers) as SupplierId[]).map((supplierId) => {
        const supplier = data.suppliers[supplierId];
        const cost = calculateProjectCost(config, cutList, supplier);
        return {
          supplierId,
          supplierName: supplier.name,
          liveStatus: supplier.liveStatus,
          websiteUrl: supplier.websiteUrl,
          totalProjectEur: cost.totalProjectEur,
          totalWoodEur: cost.totalWoodEur,
          cutServiceEur: cost.cutServiceEur,
          hardwareEur: cost.hardwareEur,
          boardsCount: cost.boardsCount,
          wastePercent: cost.wastePercent,
        };
      });

      comparisons.sort((a, b) => a.totalProjectEur - b.totalProjectEur);

      const activeSupplier = data.suppliers[config.selectedSupplier] ?? data.suppliers.leroy_merlin;
      const activeCost = calculateProjectCost(config, cutList, activeSupplier);

      res.json({
        cutList,
        structuralChecks,
        violations,
        activeCost,
        comparisons,
        fetchedAtIso: data.fetchedAtIso,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur calcul devis';
      res.status(500).json({ error: message });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.warn(`Warning: production dist directory not found at ${distPath}`);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Atelier Modul'3D server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
