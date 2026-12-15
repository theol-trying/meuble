// Liens de partage autonomes : la configuration est compressée (deflate) puis placée après le « # »
// de l'adresse. Cette partie n'est jamais envoyée au serveur : pas de limite de taille d'en-tête HTTP
// (erreur 431 au-delà de ~16 Ko) et rien à stocker côté serveur.
import { normalizeConfig, normalizeRoomContext, withoutRoomPhoto } from '../core/sanitize.ts';
import type { FurnitureConfig, RoomContextConfig, SharedProjectSnapshot } from '../core/types.ts';

export interface SharePayload {
  title: string;
  authorName: string;
  config: FurnitureConfig;
  roomContext?: RoomContextConfig;
}

const toBase64Url = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string): Uint8Array => {
  const pad = text.length % 4 === 0 ? '' : '='.repeat(4 - (text.length % 4));
  const bin = atob((text + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const blob = new Blob([bytes as BlobPart]);
  const buffer = await new Response(blob.stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(buffer);
}

/** Encode « z » + deflate si le navigateur sait compresser, sinon « j » + JSON brut. */
export async function encodeSharePayload(payload: SharePayload): Promise<string> {
  const clean: SharePayload = { ...payload, roomContext: withoutRoomPhoto(payload.roomContext) };
  const json = new TextEncoder().encode(JSON.stringify(clean));
  if (typeof CompressionStream !== 'undefined') {
    try {
      return `z${toBase64Url(await pipeThrough(json, new CompressionStream('deflate-raw')))}`;
    } catch {
      // repli sans compression
    }
  }
  return `j${toBase64Url(json)}`;
}

function toSnapshot(raw: unknown, shareId: string): SharedProjectSnapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const config = normalizeConfig(r.config);
  if (!config) return null;
  return {
    shareId,
    title: typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 100) : config.projectName,
    authorName:
      typeof r.authorName === 'string' && r.authorName.trim() ? r.authorName.trim().slice(0, 60) : 'Atelier Modul’3D',
    createdAtIso: typeof r.createdAtIso === 'string' ? r.createdAtIso : new Date().toISOString(),
    readOnly: true,
    config,
    roomContext: r.roomContext === undefined ? undefined : normalizeRoomContext(r.roomContext),
  };
}

export async function decodeSharePayload(encoded: string, shareId = 'lien'): Promise<SharedProjectSnapshot | null> {
  try {
    const kind = encoded[0];
    const bytes = fromBase64Url(encoded.slice(1));
    let jsonBytes: Uint8Array;
    if (kind === 'z') {
      if (typeof DecompressionStream === 'undefined') return null;
      jsonBytes = await pipeThrough(bytes, new DecompressionStream('deflate-raw'));
    } else if (kind === 'j') {
      jsonBytes = bytes;
    } else {
      return null;
    }
    return toSnapshot(JSON.parse(new TextDecoder().decode(jsonBytes)), shareId);
  } catch {
    return null;
  }
}

/** Ancien format (?d=…) : JSON en base64url, sans compression. */
export function decodeLegacyPayload(encoded: string, shareId: string): SharedProjectSnapshot | null {
  try {
    return toSnapshot(JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))), shareId);
  } catch {
    return null;
  }
}

export interface ShareLocation {
  /** Identifiant d'un partage stocké côté serveur (?s= ou ancien ?share=). */
  serverId: string | null;
  /** Données autonomes (#p=…). */
  hashPayload: string | null;
  /** Ancien format (?d=…). */
  legacyPayload: string | null;
}

export function readShareLocation(loc: Pick<Location, 'search' | 'hash'>): ShareLocation {
  const params = new URLSearchParams(loc.search);
  const hashParams = new URLSearchParams(loc.hash.replace(/^#/, ''));
  return {
    serverId: params.get('s') ?? params.get('share'),
    hashPayload: hashParams.get('p'),
    legacyPayload: params.get('d'),
  };
}

export function hasShareInLocation(loc: Pick<Location, 'search' | 'hash'>): boolean {
  const s = readShareLocation(loc);
  return Boolean(s.serverId || s.hashPayload || s.legacyPayload);
}
