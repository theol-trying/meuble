import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildCutList, calculateProjectCost, computeStructuralChecks, validateConstraints } from './src/core/engine.ts';
import type { FurnitureConfig, SupplierId } from './src/core/types.ts';
import { getSuppliersData } from './src/server/supplierService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'atelier-modul-3d', timestamp: new Date().toISOString() });
  });

  app.get('/api/suppliers/prices', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const data = await getSuppliersData(refresh);
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur récupération tarifs';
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
