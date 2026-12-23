// Photo du mur importée par l'utilisateur, ramenée à une taille utile : une photo de téléphone (plusieurs Mo)
// ne tiendrait ni dans le stockage de l'onglet ni dans les limites de la pièce (core/sanitize.ts).

const MAX_SIDE_PX = 2000;
/** En dessous, un fichier lisible partout est gardé tel quel. */
const KEEP_AS_IS_CHARS = 1_500_000;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Lecture impossible'));
    reader.readAsDataURL(file);
  });
}

/** Image en data URL, réduite si besoin ; le fichier d'origine si le navigateur ne sait pas la redessiner. */
export async function readRoomPhoto(file: File): Promise<string> {
  const raw = await readAsDataUrl(file);
  try {
    const img = new Image();
    img.src = raw;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && raw.length <= KEEP_AS_IS_CHARS && /^data:image\/(png|jpeg|webp);/.test(raw)) return raw;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return raw;
    ctx.fillStyle = '#ffffff'; // le JPEG n'a pas de transparence
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    return raw;
  }
}
