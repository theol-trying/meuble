import { useEffect, useState } from 'react';
import { Check, Copy, FolderOpen, Layers, Plus, Save, Share2, Trash2, UserCheck, X } from 'lucide-react';
import { getEffectiveModuleDims } from '../core/engine';
import type {
  AtelierUserProfile,
  FurnitureConfig,
  ProjectCategory,
  RoomContextConfig,
  SavedProject,
} from '../core/types';

interface ProjectLibraryModalProps {
  open: boolean;
  onClose: () => void;
  profiles: AtelierUserProfile[];
  activeProfile: AtelierUserProfile;
  onSwitchProfile: (profileId: string) => void;
  onCreateProfile: (displayName: string, email: string) => void;
  projects: SavedProject[];
  activeProjectId: string | null;
  currentConfig: FurnitureConfig;
  currentRoomContext: RoomContextConfig;
  isReadOnly: boolean;
  storageMode?: 'postgres' | 'json';
  onLoadProject: (project: SavedProject) => void;
  onSaveProject: (params: {
    id?: string;
    name: string;
    category: ProjectCategory;
    variantLabel: string;
    description: string;
    asNewVariant: boolean;
  }) => Promise<SavedProject | null>;
  onDeleteProject: (id: string) => Promise<void>;
  onCreateShareLink: () => Promise<string>;
}

const CATEGORY_LABELS: Record<'all' | ProjectCategory, string> = {
  all: 'Tous',
  banc_tv: 'Banc TV',
  bibliotheque: 'Bibliothèque',
  dressing: 'Dressing',
  buffet: 'Buffet',
  sur_mesure: 'Sur-mesure',
};

export function ProjectLibraryModal({
  open,
  onClose,
  profiles,
  activeProfile,
  onSwitchProfile,
  onCreateProfile,
  projects,
  activeProjectId,
  currentConfig,
  isReadOnly,
  storageMode = 'json',
  onLoadProject,
  onSaveProject,
  onDeleteProject,
  onCreateShareLink,
}: ProjectLibraryModalProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | ProjectCategory>('all');
  const [draftName, setDraftName] = useState(currentConfig.projectName || 'Projet sur-mesure');
  const [draftCategory, setDraftCategory] = useState<ProjectCategory>('banc_tv');
  const [draftVariant, setDraftVariant] = useState('v1 Atelier');
  const [draftDesc, setDraftDesc] = useState('Configuration personnalisée avec quincaillerie et débit optimisé');

  const [newProfileOpen, setNewProfileOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileEmail, setNewProfileEmail] = useState('');

  const [shareUrl, setShareUrl] = useState<string>('');
  const [copiedShare, setCopiedShare] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setDraftName(currentConfig.projectName || 'Projet sur-mesure');
      setShareUrl('');
      setCopiedShare(false);
    }
  }, [open, currentConfig.projectName]);

  if (!open) return null;

  const filtered =
    categoryFilter === 'all' ? projects : projects.filter((p) => p.category === categoryFilter);

  const handleSave = async (asNewVariant: boolean) => {
    setBusy(true);
    try {
      await onSaveProject({
        id: activeProjectId ?? undefined,
        name: draftName.trim() || currentConfig.projectName || 'Projet Atelier',
        category: draftCategory,
        variantLabel: asNewVariant ? `${draftVariant} (copie)` : draftVariant,
        description: draftDesc.trim(),
        asNewVariant,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleShare = async () => {
    setBusy(true);
    setCopiedShare(false);
    try {
      const url = await onCreateShareLink();
      setShareUrl(url);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyShare = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/50 flex items-center justify-center p-3 sm:p-6 no-print"
      data-testid="project-library-modal"
    >
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="w-5 h-5 text-zinc-800 dark:text-zinc-200" />
            <div>
              <h2 className="text-base font-bold text-zinc-950 dark:text-zinc-50">
                Comptes Atelier, Bibliothèque de Projets &amp; Partage
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Enregistrez plusieurs variantes et générez des liens en lecture seule · Stockage :{' '}
                <strong className="text-zinc-700 dark:text-zinc-200">
                  {storageMode === 'postgres' ? 'PostgreSQL managé' : 'Fichier local JSON'}
                </strong>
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
          {/* Atelier account switcher */}
          <div className="bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                <UserCheck className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                <span>Compte actif : {activeProfile.displayName}</span>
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
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-700">
                <input
                  type="text"
                  placeholder="Nom de l'atelier ou client"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="email"
                  placeholder="Email (optionnel)"
                  value={newProfileEmail}
                  onChange={(e) => setNewProfileEmail(e.target.value)}
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newProfileName.trim()) return;
                    onCreateProfile(newProfileName.trim(), newProfileEmail.trim() || 'atelier@modul3d.local');
                    setNewProfileName('');
                    setNewProfileEmail('');
                    setNewProfileOpen(false);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white rounded-lg cursor-pointer"
                >
                  Créer profil
                </button>
              </div>
            )}
          </div>

          {/* Save current / Duplicate / Share Link */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                Projet courant : {currentConfig.projectName}
              </div>
              {isReadOnly && (
                <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                  Lien partagé en lecture seule — dupliquez pour modifier
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="block">
                <span className="block text-[10px] text-zinc-500 mb-0.5">Nom du projet</span>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-zinc-50 border border-zinc-300 rounded-lg"
                />
              </label>
              <label className="block">
                <span className="block text-[10px] text-zinc-500 mb-0.5">Catégorie</span>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as ProjectCategory)}
                  className="w-full px-2.5 py-1.5 bg-zinc-50 border border-zinc-300 rounded-lg"
                >
                  <option value="banc_tv">Banc TV</option>
                  <option value="bibliotheque">Bibliothèque</option>
                  <option value="dressing">Dressing</option>
                  <option value="buffet">Buffet / Enfilade</option>
                  <option value="sur_mesure">Sur-mesure libre</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-[10px] text-zinc-500 mb-0.5">Étiquette variante</span>
                <input
                  type="text"
                  value={draftVariant}
                  onChange={(e) => setDraftVariant(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-zinc-50 border border-zinc-300 rounded-lg"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSave(false)}
                data-testid="btn-save-project"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Enregistrer</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSave(true)}
                data-testid="btn-duplicate-variant"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-zinc-800 border border-zinc-300 rounded-lg hover:bg-zinc-100 cursor-pointer disabled:opacity-60"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Dupliquer variante</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleShare()}
                data-testid="btn-generate-share"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60 ml-auto"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Lien partage lecture seule</span>
              </button>
            </div>

            {shareUrl && (
              <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 text-xs">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  data-testid="input-share-url"
                  className="flex-1 bg-white px-2.5 py-1 border border-emerald-300 rounded-md font-mono text-[11px] text-zinc-800"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyShare()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-700 text-white font-semibold rounded-md cursor-pointer shrink-0"
                >
                  {copiedShare ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedShare ? 'Copié' : 'Copier'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Saved projects & starter presets */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">
                Bibliothèque ({filtered.length} modèle{filtered.length > 1 ? 's' : ''})
              </h3>
              <div className="flex flex-wrap gap-1 bg-zinc-100 dark:bg-zinc-800 p-1 rounded-lg">
                {(Object.keys(CATEGORY_LABELS) as Array<'all' | ProjectCategory>).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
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

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filtered.map((proj) => {
                const totalW = proj.config.modules.reduce(
                  (s, m) => s + getEffectiveModuleDims(m, proj.config).widthMm,
                  0,
                );
                const isPreset = proj.id.startsWith('preset-');
                const isActive = proj.id === activeProjectId;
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
                        <div>
                          <div className="text-xs font-bold text-zinc-950 dark:text-zinc-50">{proj.name}</div>
                          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{proj.description}</div>
                        </div>
                        <span className="px-2 py-0.5 text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 rounded-md shrink-0">
                          {proj.variantLabel}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400 pt-1">
                        {totalW} × {proj.config.defaultDepthMm} × {proj.config.defaultHeightMm} mm ·{' '}
                        {proj.config.modules.length} compartiments
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                      <span className="text-[10px] text-zinc-400">
                        {CATEGORY_LABELS[proj.category]}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {!isPreset && (
                          <button
                            type="button"
                            onClick={() => void onDeleteProject(proj.id)}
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
                          Ouvrir dans le studio
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
