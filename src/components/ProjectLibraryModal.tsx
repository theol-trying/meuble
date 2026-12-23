import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudOff,
  Copy,
  Download,
  FolderOpen,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Share2,
  ShoppingCart,
  Smartphone,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { mountedDimensionsMm } from '../core/engine';
import type { GrainLockByZone } from '../core/groupedOrder';
import type {
  AtelierUserProfile,
  FurnitureConfig,
  ProjectCategory,
  SavedProject,
  SupplierId,
  SupplierProfile,
} from '../core/types';
import { useBackdropClose } from '../hooks/useBackdropClose';
import type { AdoptCodeResult, SyncState } from '../hooks/useProjectLibrary';

// Commande groupée : fenêtre chargée seulement quand on l'ouvre.
const GroupedOrderModal = lazy(() => import('./GroupedOrderModal').then((m) => ({ default: m.GroupedOrderModal })));

interface ProjectLibraryModalProps {
  open: boolean;
  onClose: () => void;
  profiles: AtelierUserProfile[];
  activeProfile: AtelierUserProfile;
  onSwitchProfile: (profileId: string) => void;
  onCreateProfile: (displayName: string) => void;
  projects: SavedProject[];
  presets: SavedProject[];
  activeProjectId: string | null;
  currentConfig: FurnitureConfig;
  isReadOnly: boolean;
  syncEnabled: boolean;
  syncState: SyncState;
  storageFull: boolean;
  workspaceCode: string | null;
  onAdoptWorkspaceCode: (code: string) => Promise<AdoptCodeResult>;
  onSyncNow: () => void;
  onLoadProject: (project: SavedProject) => void;
  onSaveProject: (params: {
    id?: string;
    name: string;
    category: ProjectCategory;
    variantLabel: string;
    description: string;
    asNewVariant: boolean;
  }) => SavedProject | null;
  onDeleteProject: (id: string) => void;
  onCreateShareLink: () => Promise<string>;
  onExportProjects: () => void;
  onImportProjects: (fileText: string) => { imported: number; rejected: number };
  /** Fournisseurs avec les prix personnels de l'utilisateur (commande groupée). */
  suppliers: Record<SupplierId, SupplierProfile>;
  /** Sens du fil de l'onglet calepinage (commande groupée). */
  grainLockByZone?: GrainLockByZone;
  /** Des chutes en stock sont employées par le calepinage (la commande groupée les ignore). */
  stockActive?: boolean;
}

const CATEGORY_LABELS: Record<'all' | ProjectCategory, string> = {
  all: 'Tous',
  banc_tv: 'Banc TV',
  bibliotheque: 'Bibliothèque',
  dressing: 'Dressing',
  buffet: 'Buffet',
  sur_mesure: 'Sur-mesure',
};

const ADOPT_MESSAGES: Record<AdoptCodeResult, string> = {
  ok: 'Code accepté : les deux bibliothèques sont fusionnées.',
  invalid: 'Code invalide : copiez-le en entier depuis l’autre appareil.',
  refused: 'Code refusé par le serveur. Vos projets et votre code actuel sont conservés.',
  empty: 'Aucun projet trouvé pour ce code. Vos projets et votre code actuel sont conservés.',
  unreachable: 'Serveur injoignable, réessayez dans un instant. Votre code actuel est conservé.',
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function ProjectLibraryModal({
  open,
  onClose,
  profiles,
  activeProfile,
  onSwitchProfile,
  onCreateProfile,
  projects,
  presets,
  activeProjectId,
  currentConfig,
  isReadOnly,
  syncEnabled,
  syncState,
  storageFull,
  workspaceCode,
  onAdoptWorkspaceCode,
  onSyncNow,
  onLoadProject,
  onSaveProject,
  onDeleteProject,
  onCreateShareLink,
  onExportProjects,
  onImportProjects,
  suppliers,
  grainLockByZone,
  stockActive = false,
}: ProjectLibraryModalProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | ProjectCategory>('all');
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const [draftName, setDraftName] = useState(currentConfig.projectName || 'Projet sur-mesure');
  const [draftCategory, setDraftCategory] = useState<ProjectCategory>('sur_mesure');
  const [draftVariant, setDraftVariant] = useState('v1');
  const [draftDesc, setDraftDesc] = useState('');

  const [newProfileOpen, setNewProfileOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');

  const [shareUrl, setShareUrl] = useState<string>('');
  const [copied, setCopied] = useState<'share' | 'code' | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [codeDraft, setCodeDraft] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);
  const backdrop = useBackdropClose(onClose);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Projets cochés pour une commande groupée (jamais les modèles de départ).
  const [groupSelection, setGroupSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [groupedOpen, setGroupedOpen] = useState(false);
  const groupedProjects = useMemo(() => projects.filter((p) => groupSelection.has(p.id)), [projects, groupSelection]);

  useEffect(() => {
    if (!open) return;
    setDraftName(activeProject?.name ?? (currentConfig.projectName || 'Projet sur-mesure'));
    setDraftCategory(activeProject?.category ?? 'sur_mesure');
    setDraftVariant(activeProject?.variantLabel ?? 'v1');
    setDraftDesc(activeProject?.description ?? '');
    setShareUrl('');
    setCopied(null);
    setNotice(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Échap ferme d'abord la commande groupée, qui s'en charge elle-même.
      if (e.key === 'Escape' && !groupedOpen) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, groupedOpen]);

  if (!open) return null;

  const filteredProjects =
    categoryFilter === 'all' ? projects : projects.filter((p) => p.category === categoryFilter);
  const filteredPresets =
    categoryFilter === 'all' ? presets : presets.filter((p) => p.category === categoryFilter);

  const handleSave = (asNewVariant: boolean) => {
    const saved = onSaveProject({
      id: activeProjectId ?? undefined,
      name: draftName.trim() || currentConfig.projectName || 'Projet Atelier',
      category: draftCategory,
      variantLabel: asNewVariant ? `${draftVariant} (copie)` : draftVariant,
      description: draftDesc.trim(),
      asNewVariant,
    });
    if (saved) setNotice(asNewVariant ? 'Nouvelle variante enregistrée.' : 'Projet enregistré.');
  };

  const handleShare = async () => {
    setBusy(true);
    setCopied(null);
    try {
      setShareUrl(await onCreateShareLink());
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (text: string, which: 'share' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // presse-papiers refusé : le texte reste sélectionnable
    }
  };

  const handleDelete = (proj: SavedProject) => {
    if (window.confirm(`Supprimer définitivement « ${proj.name} » (${proj.variantLabel}) ?`)) {
      onDeleteProject(proj.id);
    }
  };

  const handleAdoptCode = async () => {
    setCodeBusy(true);
    setNotice('Vérification du code sur le serveur…');
    const result = await onAdoptWorkspaceCode(codeDraft);
    setCodeBusy(false);
    setNotice(ADOPT_MESSAGES[result]);
    if (result === 'ok') setCodeDraft('');
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10_000_000) {
      setNotice('Fichier trop volumineux (10 Mo maximum).');
      return;
    }
    const { imported, rejected } = onImportProjects(await file.text());
    setNotice(
      imported > 0
        ? `${imported} projet${imported > 1 ? 's' : ''} importé${imported > 1 ? 's' : ''}${rejected ? ` · ${rejected} ignoré${rejected > 1 ? 's' : ''}` : ''}.`
        : 'Aucun projet valide dans ce fichier.',
    );
  };

  const syncLabel = syncState.kind === 'connecting'
    ? 'Connexion au serveur… (réveil, jusqu’à 1 min)'
    : !syncEnabled
    ? 'Projets enregistrés dans ce navigateur uniquement'
    : syncState.kind === 'syncing'
      ? 'Synchronisation en cours…'
      : syncState.kind === 'synced'
        ? `Sauvegardés sur le serveur · ${formatDate(syncState.atIso)}`
        : syncState.kind === 'error'
          ? `Synchronisation en échec : ${syncState.message}`
          : 'Sauvegarde serveur disponible';

  const toggleGroupSelection = (id: string) => {
    setGroupSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderCard = (proj: SavedProject, isPreset: boolean) => {
    const mounted = mountedDimensionsMm(proj.config);
    const isActive = proj.id === activeProjectId;
    const isGrouped = !isPreset && groupSelection.has(proj.id);
    return (
      <div
        key={proj.id}
        className={`border rounded-xl p-3.5 flex flex-col justify-between gap-3 ${
          isActive
            ? 'border-zinc-900 dark:border-amber-500 bg-zinc-50 dark:bg-zinc-800/70'
            : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'
        }`}
      >
        <div className="space-y-1">
          <div className="flex items-start justify-between gap-2">
            {!isPreset && (
              <input
                type="checkbox"
                checked={isGrouped}
                onChange={() => toggleGroupSelection(proj.id)}
                aria-label={`Ajouter « ${proj.name} » (${proj.variantLabel}) à la commande groupée`}
                title="Ajouter à la commande groupée"
                data-testid={`chk-group-${proj.id}`}
                className="mt-0.5 w-3.5 h-3.5 shrink-0 accent-zinc-900 dark:accent-amber-500 cursor-pointer"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-zinc-950 dark:text-zinc-50 truncate">{proj.name}</div>
              {proj.description && (
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2">{proj.description}</div>
              )}
            </div>
            <span className="px-2 py-0.5 text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 rounded-md shrink-0">
              {proj.variantLabel}
            </span>
          </div>
          <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400 pt-1">
            {mounted.widthMm} × {mounted.depthMm} × {mounted.heightMm} mm · {proj.config.modules.length}{' '}
            compartiment{proj.config.modules.length > 1 ? 's' : ''}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
          <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
            {CATEGORY_LABELS[proj.category]}
            {!isPreset && ` · ${formatDate(proj.updatedAtIso)}`}
          </span>
          <div className="flex items-center gap-1.5">
            {!isPreset && (
              <button
                type="button"
                onClick={() => handleDelete(proj)}
                aria-label={`Supprimer ${proj.name}`}
                className="p-1.5 text-zinc-400 hover:text-red-600 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onLoadProject(proj);
                onClose();
              }}
              data-testid={`btn-load-project-${proj.id}`}
              className="px-3 py-1.5 text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white rounded-lg hover:opacity-90 cursor-pointer"
            >
              Ouvrir
            </button>
          </div>
        </div>
      </div>
    );
  };

  const inputClass =
    'w-full px-2.5 py-1.5 bg-zinc-50 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100';

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/50 flex items-center justify-center p-3 sm:p-6 no-print"
      data-testid="project-library-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="library-title"
      {...backdrop}
    >
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderOpen className="w-5 h-5 text-zinc-800 dark:text-zinc-200 shrink-0" />
            <div className="min-w-0">
              <h2 id="library-title" className="text-base font-bold text-zinc-950 dark:text-zinc-50">
                Mes projets &amp; partage
              </h2>
              <p
                className={`text-[11px] flex items-center gap-1 ${
                  syncState.kind === 'error' ? 'text-red-600' : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {!syncEnabled && syncState.kind !== 'connecting' && <CloudOff className="w-3 h-3 shrink-0" />}
                <span className="truncate">{syncLabel}</span>
                {syncEnabled && (
                  <button
                    type="button"
                    onClick={onSyncNow}
                    aria-label="Synchroniser maintenant"
                    className="p-0.5 rounded hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncState.kind === 'syncing' || syncState.kind === 'connecting' ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la bibliothèque"
            className="p-2 rounded-lg text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {(!syncEnabled || storageFull) && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
              {storageFull
                ? 'Le stockage de ce navigateur est plein : le dernier enregistrement n’a pas pu être conservé. Exportez vos projets puis supprimez-en quelques-uns.'
                : 'Vos projets restent dans ce navigateur (ils disparaissent si vous videz ses données). Exportez régulièrement une copie (.json) pour les garder en sécurité ou les ouvrir sur un autre appareil.'}
            </div>
          )}

          {/* Profil (nom affiché sur les liens de partage) */}
          <div className="bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                <UserCheck className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                <span>Signé : {activeProfile.displayName}</span>
                <span className="text-[10px] font-medium px-2 py-0.5 bg-zinc-200 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200 rounded-md">
                  {activeProfile.roleLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setNewProfileOpen((o) => !o)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nouveau profil</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {profiles.map((prof) => (
                <button
                  key={prof.id}
                  type="button"
                  onClick={() => onSwitchProfile(prof.id)}
                  aria-pressed={prof.id === activeProfile.id}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    prof.id === activeProfile.id
                      ? 'bg-zinc-900 dark:bg-amber-600 text-white border-zinc-900 dark:border-amber-600'
                      : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  {prof.displayName}
                </button>
              ))}
            </div>
            {newProfileOpen && (
              <form
                className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-700"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newProfileName.trim()) return;
                  onCreateProfile(newProfileName.trim());
                  setNewProfileName('');
                  setNewProfileOpen(false);
                }}
              >
                <input
                  type="text"
                  maxLength={60}
                  placeholder="Nom de l'atelier ou du client"
                  aria-label="Nom du nouveau profil"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white rounded-lg cursor-pointer"
                >
                  Créer
                </button>
                <span className="w-full text-[10px] text-zinc-500">Le profil reste dans ce navigateur ; seul son nom apparaît sur vos liens de partage.</span>
              </form>
            )}
          </div>

          {/* Enregistrer / dupliquer / partager */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                Projet courant : {currentConfig.projectName}
              </div>
              {isReadOnly && (
                <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                  Lien partagé en lecture seule — enregistrez une copie pour le modifier
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="block">
                <span className="block text-[10px] text-zinc-500 mb-0.5">Nom du projet</span>
                <input type="text" maxLength={100} value={draftName} onChange={(e) => setDraftName(e.target.value)} className={inputClass} />
              </label>
              <label className="block">
                <span className="block text-[10px] text-zinc-500 mb-0.5">Catégorie</span>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as ProjectCategory)}
                  className={inputClass}
                >
                  <option value="banc_tv">Banc TV</option>
                  <option value="bibliotheque">Bibliothèque</option>
                  <option value="dressing">Dressing</option>
                  <option value="buffet">Buffet / Enfilade</option>
                  <option value="sur_mesure">Sur-mesure libre</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-[10px] text-zinc-500 mb-0.5">Étiquette de variante</span>
                <input type="text" maxLength={60} value={draftVariant} onChange={(e) => setDraftVariant(e.target.value)} className={inputClass} />
              </label>
              <label className="block sm:col-span-3">
                <span className="block text-[10px] text-zinc-500 mb-0.5">Description (facultative)</span>
                <input
                  type="text"
                  maxLength={300}
                  value={draftDesc}
                  placeholder="Matériaux, pièce, remarques…"
                  onChange={(e) => setDraftDesc(e.target.value)}
                  className={inputClass}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSave(isReadOnly)}
                data-testid="btn-save-project"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white rounded-lg hover:opacity-90 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isReadOnly ? 'Enregistrer une copie' : 'Enregistrer'}</span>
              </button>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => handleSave(true)}
                  data-testid="btn-duplicate-variant"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 border border-zinc-300 dark:border-zinc-700 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-700 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Enregistrer comme variante</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleShare()}
                data-testid="btn-generate-share"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60 ml-auto"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Lien de partage (lecture seule)</span>
              </button>
            </div>

            {notice && <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">{notice}</div>}

            {shareUrl && (
              <div className="flex items-center gap-2 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-lg p-2.5 text-xs">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  aria-label="Lien de partage"
                  onFocus={(e) => e.currentTarget.select()}
                  data-testid="input-share-url"
                  className="flex-1 min-w-0 bg-white dark:bg-zinc-900 px-2.5 py-1 border border-emerald-300 dark:border-emerald-800 rounded-md font-mono text-[11px] text-zinc-800 dark:text-zinc-200"
                />
                <button
                  type="button"
                  onClick={() => void copyText(shareUrl, 'share')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-700 text-white font-semibold rounded-md cursor-pointer shrink-0"
                >
                  {copied === 'share' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied === 'share' ? 'Copié' : 'Copier'}</span>
                </button>
              </div>
            )}
            {shareUrl && (
              <div className="text-[10px] text-zinc-500 dark:text-zinc-400" data-testid="share-url-validity">
                {shareUrl.includes('?s=')
                  ? 'Lien court, valable 6 mois.'
                  : 'Lien autonome : le projet est contenu dans l’adresse elle-même, sans date limite.'}
              </div>
            )}
          </div>

          {/* Sauvegarde : export / import / autre appareil */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 mr-auto">Sauvegarde de mes projets</span>
              <button
                type="button"
                onClick={onExportProjects}
                disabled={projects.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exporter (.json)</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importer</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  void handleImportFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
            {syncEnabled && workspaceCode && (
              <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Retrouver ces projets sur un autre appareil</span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Copiez ce code secret puis collez-le sur l’autre appareil. Ne le partagez pas : il donne accès à vos projets.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    readOnly
                    value={workspaceCode}
                    aria-label="Code de synchronisation"
                    className="flex-1 min-w-[180px] px-2.5 py-1 text-[11px] font-mono bg-zinc-50 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => void copyText(workspaceCode, 'code')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold border border-zinc-300 dark:border-zinc-700 rounded-md cursor-pointer"
                  >
                    {copied === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied === 'code' ? 'Copié' : 'Copier'}</span>
                  </button>
                </div>
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAdoptCode();
                  }}
                >
                  <input
                    type="text"
                    value={codeDraft}
                    onChange={(e) => setCodeDraft(e.target.value)}
                    placeholder="Coller le code d'un autre appareil"
                    aria-label="Code d'un autre appareil"
                    className="flex-1 min-w-[180px] px-2.5 py-1 text-[11px] font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-md"
                  />
                  <button
                    type="submit"
                    disabled={codeBusy || !codeDraft.trim()}
                    className="px-2.5 py-1 text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white rounded-md cursor-pointer disabled:opacity-50"
                  >
                    Utiliser ce code
                  </button>
                </form>
              </div>
            )}
          </div>

          {/* Projets */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">
                Mes projets ({filteredProjects.length})
              </h3>
              <div className="flex flex-wrap gap-1 bg-zinc-100 dark:bg-zinc-800 p-1 rounded-lg">
                {(Object.keys(CATEGORY_LABELS) as Array<'all' | ProjectCategory>).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    aria-pressed={categoryFilter === cat}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-amber-400 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                    }`}
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>
            </div>
            {projects.length >= 2 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span className="mr-auto">
                  {groupedProjects.length < 2
                    ? 'Cochez au moins deux projets pour les commander en une fois (débit et calepinage communs).'
                    : `${groupedProjects.length} projets cochés : une seule liste de débit, les chutes de l’un servent aux autres.`}
                </span>
                {groupedProjects.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setGroupSelection(new Set())}
                    className="px-2 py-1 font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                  >
                    Tout décocher
                  </button>
                )}
                <button
                  type="button"
                  disabled={groupedProjects.length < 2}
                  onClick={() => setGroupedOpen(true)}
                  data-testid="btn-grouped-order"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white rounded-lg hover:opacity-90 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  <span>Commande groupée ({groupedProjects.length})</span>
                </button>
              </div>
            )}
            {filteredProjects.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Aucun projet enregistré{categoryFilter !== 'all' ? ' dans cette catégorie' : ''} pour l’instant.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{filteredProjects.map((p) => renderCard(p, false))}</div>
            )}
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">
              Modèles de départ ({filteredPresets.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{filteredPresets.map((p) => renderCard(p, true))}</div>
          </div>
        </div>
      </div>
      {groupedOpen && groupedProjects.length > 0 && (
        <Suspense fallback={null}>
          <GroupedOrderModal
            projects={groupedProjects}
            suppliers={suppliers}
            defaultSupplierId={currentConfig.selectedSupplier}
            kerfMm={currentConfig.sawKerfMm}
            grainLockByZone={grainLockByZone}
            stockIgnored={stockActive}
            onClose={() => setGroupedOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
