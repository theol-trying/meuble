import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/server/app.ts';
import { createStore } from './src/server/storage.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const store = createStore();
const app = await createApp({
  store,
  isProd: process.env.NODE_ENV === 'production',
  distPath: path.resolve(__dirname, 'dist'),
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Atelier Modul'3D : http://localhost:${PORT} (stockage ${store.mode}${store.durable ? ', durable' : ', non durable'})`);
});
