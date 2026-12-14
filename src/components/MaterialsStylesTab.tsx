import { MATERIAL_LIST } from '../core/materials';
import type {
  DoorStyle,
  FrontType,
  FurnitureConfig,
  HandleStyle,
  MaterialId,
  ModuleConfig,
} from '../core/types';

interface MaterialsStylesTabProps {
  config: FurnitureConfig;
  selectedModuleId: string;
  onSelectModule: (id: string) => void;
  onChangeConfig: (updater: (prev: FurnitureConfig) => FurnitureConfig) => void;
}

const FRONT_TYPES: Array<{ id: FrontType; label: string }> = [
  { id: 'coffre', label: 'Coffre relevable' },
  { id: 'porte_gauche', label: 'Porte battante G' },
  { id: 'porte_droite', label: 'Porte battante D' },
  { id: 'double_porte', label: 'Double porte' },
  { id: 'tiroirs_2', label: '2 Tiroirs' },
  { id: 'tiroirs_3', label: '3 Tiroirs' },
  { id: 'abattant', label: 'Abattant bar' },
  { id: 'niche', label: 'Niche ouverte' },
];

const DOOR_STYLES: Array<{ id: DoorStyle; label: string }> = [
  { id: 'lisse', label: 'Lisse affleurant' },
  { id: 'gorge', label: 'Gorge usinée J' },
  { id: 'shaker', label: 'Cadre Shaker' },
  { id: 'tasseaux', label: 'Tasseaux flûtés' },
  { id: 'verriere', label: 'Verrière acier' },
];

const HANDLE_STYLES: Array<{ id: HandleStyle; label: string }> = [
  { id: 'push_open', label: 'Push-to-open (sans poignée)' },
  { id: 'bouton_laiton', label: 'Bouton laiton brossé' },
  { id: 'barre_noir', label: 'Barre acier noir' },
  { id: 'cuir_cognac', label: 'Lanière cuir cognac' },
];

function MaterialZonePicker({
  label,
  hint,
  selectedId,
  thicknessMm,
  onSelectMaterial,
  onChangeThickness,
}: {
  label: string;
  hint: string;
  selectedId: MaterialId;
  thicknessMm: number;
  onSelectMaterial: (id: MaterialId) => void;
  onChangeThickness: (mm: number) => void;
}) {
  return (
    <div className="border border-zinc-200 bg-white rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-zinc-900">{label}</div>
          <div className="text-[11px] text-zinc-500">{hint}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <label className="text-[11px] text-zinc-500">Ép.</label>
          <input
            type="number"
            min={10}
            max={38}
            step={1}
            aria-label={`Épaisseur ${label} en millimètres`}
            value={thicknessMm}
            onChange={(e) =>
              onChangeThickness(Math.min(38, Math.max(10, Math.round(Number(e.target.value) || 18))))
            }
            className="w-16 px-2 py-1 text-xs font-mono font-semibold text-right border border-zinc-300 rounded-md"
          />
          <span className="text-[11px] font-mono text-zinc-500">mm</span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {MATERIAL_LIST.map((mat) => {
          const active = mat.id === selectedId;
          return (
            <button
              key={mat.id}
              type="button"
              onClick={() => onSelectMaterial(mat.id)}
              className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border text-left text-[11px] transition-colors cursor-pointer ${
                active
                  ? 'border-zinc-900 bg-zinc-900 text-white font-medium'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              <span
                className="w-3.5 h-3.5 rounded-sm border border-black/15 shrink-0"
                style={{ backgroundColor: mat.colorHex }}
              />
              <span className="truncate">{mat.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function MaterialsStylesTab({
  config,
  selectedModuleId,
  onSelectModule,
  onChangeConfig,
}: MaterialsStylesTabProps) {
  const selectedModule = config.modules.find((m) => m.id === selectedModuleId) ?? config.modules[0];

  const updateModule = (modId: string, updater: (m: ModuleConfig) => ModuleConfig) => {
    onChangeConfig((prev) => ({
      ...prev,
      modules: prev.modules.map((m) => (m.id === modId ? updater(m) : m)),
    }));
  };

  const applyFrontStyleToAll = () => {
    if (!selectedModule) return;
    const { doorStyle, handleStyle } = selectedModule.exterior;
    onChangeConfig((prev) => ({
      ...prev,
      modules: prev.modules.map((m) => ({
        ...m,
        exterior: { ...m.exterior, doorStyle, handleStyle },
      })),
    }));
  };

  return (
    <div className="space-y-6">
      {/* 3-Zone Real-Time PBR Materials */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-zinc-900">Matériaux &amp; Épaisseurs par zone</h3>

        <MaterialZonePicker
          label="Structure visible (joues & plateau)"
          hint="Côtés extérieurs, dessus et niches ouvertes"
          selectedId={config.visibleMaterialId}
          thicknessMm={config.visibleThicknessMm}
          onSelectMaterial={(id) => onChangeConfig((prev) => ({ ...prev, visibleMaterialId: id }))}
          onChangeThickness={(mm) => onChangeConfig((prev) => ({ ...prev, visibleThicknessMm: mm }))}
        />

        <MaterialZonePicker
          label="Façades &amp; couvercle"
          hint="Portes, tiroirs, abattant et couvercle de coffre"
          selectedId={config.frontMaterialId}
          thicknessMm={config.frontThicknessMm}
          onSelectMaterial={(id) => onChangeConfig((prev) => ({ ...prev, frontMaterialId: id }))}
          onChangeThickness={(mm) => onChangeConfig((prev) => ({ ...prev, frontThicknessMm: mm }))}
        />

        <MaterialZonePicker
          label="Zones cachées &amp; aménagements"
          hint="Fonds bas, traverses, séparateurs, caissons tiroirs"
          selectedId={config.hiddenMaterialId}
          thicknessMm={config.hiddenThicknessMm}
          onSelectMaterial={(id) => onChangeConfig((prev) => ({ ...prev, hiddenMaterialId: id }))}
          onChangeThickness={(mm) => onChangeConfig((prev) => ({ ...prev, hiddenThicknessMm: mm }))}
        />
      </div>

      {/* Per-Compartment Exterior Style & Interior Fittings */}
      {selectedModule && (
        <div className="border-t border-zinc-200 pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-900">
              Style extérieur &amp; aménagement intérieur
            </h3>
            <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-lg">
              {config.modules.map((m, idx) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectModule(m.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    m.id === selectedModule.id ? 'bg-white text-zinc-950 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  {idx + 1}. {m.name}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-4">
            {/* Opening / Front Type */}
            <div>
              <div className="text-xs font-medium text-zinc-700 mb-2">Type d’ouverture / compartiment</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {FRONT_TYPES.map((ft) => (
                  <button
                    key={ft.id}
                    type="button"
                    onClick={() =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        exterior: { ...m.exterior, frontType: ft.id },
                      }))
                    }
                    className={`px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      selectedModule.exterior.frontType === ft.id
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                    }`}
                  >
                    {ft.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Door Style & Handle */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="door-style-select" className="block text-xs font-medium text-zinc-700 mb-1">
                  Style visuel extérieur
                </label>
                <select
                  id="door-style-select"
                  value={selectedModule.exterior.doorStyle}
                  onChange={(e) =>
                    updateModule(selectedModule.id, (m) => ({
                      ...m,
                      exterior: { ...m.exterior, doorStyle: e.target.value as DoorStyle },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-xs font-medium bg-white border border-zinc-300 rounded-lg"
                >
                  {DOOR_STYLES.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="handle-style-select" className="block text-xs font-medium text-zinc-700 mb-1">
                  Poignée / Préhension
                </label>
                <select
                  id="handle-style-select"
                  value={selectedModule.exterior.handleStyle}
                  onChange={(e) =>
                    updateModule(selectedModule.id, (m) => ({
                      ...m,
                      exterior: { ...m.exterior, handleStyle: e.target.value as HandleStyle },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-xs font-medium bg-white border border-zinc-300 rounded-lg"
                >
                  {HANDLE_STYLES.map((hs) => (
                    <option key={hs.id} value={hs.id}>
                      {hs.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={applyFrontStyleToAll}
                className="text-xs font-medium text-zinc-700 underline underline-offset-4 hover:text-zinc-950 cursor-pointer"
              >
                Appliquer ce style de façade à tous les modules
              </button>
            </div>

            {/* Interior Fittings */}
            <div className="border-t border-zinc-200 pt-3 space-y-3">
              <div className="text-xs font-semibold text-zinc-800">Aménagement intérieur du compartiment</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="shelves-count-select" className="block text-[11px] text-zinc-600 mb-1">
                    Étagères réglables (0–4)
                  </label>
                  <select
                    id="shelves-count-select"
                    value={selectedModule.interior.shelvesCount}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        interior: { ...m.interior, shelvesCount: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-zinc-300 rounded-lg"
                  >
                    {[0, 1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n} tablette{n > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="dividers-count-select" className="block text-[11px] text-zinc-600 mb-1">
                    Séparateurs verticaux (0–2)
                  </label>
                  <select
                    id="dividers-count-select"
                    value={selectedModule.interior.verticalDividers}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        interior: { ...m.interior, verticalDividers: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-zinc-300 rounded-lg"
                  >
                    {[0, 1, 2].map((n) => (
                      <option key={n} value={n}>
                        {n} séparateur{n > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedModule.interior.innerDrawerTray}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        interior: { ...m.interior, innerDrawerTray: e.target.checked },
                      }))
                    }
                    className="rounded border-zinc-400"
                  />
                  <span>Tiroir intérieur à l’anglaise</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedModule.interior.ledStrip}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        interior: { ...m.interior, ledStrip: e.target.checked },
                      }))
                    }
                    className="rounded border-zinc-400"
                  />
                  <span>Éclairage LED 2700K</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedModule.interior.softClose}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        interior: { ...m.interior, softClose: e.target.checked },
                      }))
                    }
                    className="rounded border-zinc-400"
                  />
                  <span>Amortisseurs soft-close</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
