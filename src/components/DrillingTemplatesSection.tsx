import { useMemo, useState } from 'react';
import { BookOpen, Download, Printer, Ruler } from 'lucide-react';
import { resolveAssemblyMethod } from '../core/assembly';
import {
  computeModuleDrillingPlans,
  generate1To1DrillingSvg,
  generateAllDrillingTemplatePages,
  type DrillingTemplateKind,
} from '../core/drilling';
import type { AssemblyMethod, FurnitureConfig } from '../core/types';
import { triggerBlobDownload } from '../lib/browserStorage';

interface DrillingTemplatesSectionProps {
  config: FurnitureConfig;
}

type TemplateTab = { id: DrillingTemplateKind; label: string; spec: string };

const TEMPLATE_TABS: TemplateTab[] = [
  {
    id: 'hinge_35',
    label: 'Charnière Ø35 mm & Embase',
    spec: 'Cuvette Ø35 mm (K=5 mm · centre 22,5 mm) + embase 32 mm (recul 37 mm)',
  },
  {
    id: 'system_32',
    label: 'Crémaillère Système 32',
    spec: 'Perçages Ø5 mm au pas vertical de 32 mm · recul de 37 mm du chant avant, ou du double rail',
  },
];

/** Gabarits d'assemblage proposés selon le mode choisi (cotes détaillées dans core/assembly.ts). */
const JOINERY_TABS: Record<AssemblyMethod, TemplateTab[]> = {
  tourillons: [
    {
      id: 'dowels_8',
      label: 'Tourillons Ø8×30 mm',
      spec: 'Centrés à mi-épaisseur · 20 mm dans le chant, 12 mm dans la face · à 32 mm des bords et au milieu',
    },
  ],
  excentriques: [
    {
      id: 'cam_15',
      label: 'Excentriques Ø15',
      spec: 'Boîtier Ø15 à 24 mm du chant (prof. 12 à 13,5 mm) · passage Ø8 dans le chant · tige Ø5 × 11 mm',
    },
    {
      id: 'dowels_8',
      label: 'Tourillons d’alignement',
      spec: 'Ø8 × 30 mm à mi-épaisseur, posés sans colle entre deux excentriques',
    },
  ],
  vis_confirmat: [
    {
      id: 'confirmat_7',
      label: 'Vis confirmat 7×50',
      spec: 'Foret étagé : Ø7 à travers la joue + fraisure Ø10, puis Ø5 dans le chant · 50 mm des bords',
    },
  ],
};

export function DrillingTemplatesSection({ config }: DrillingTemplatesSectionProps) {
  const plans = useMemo(() => computeModuleDrillingPlans(config), [config]);
  const [selectedModId, setSelectedModId] = useState<string>(() => plans[0]?.moduleId ?? '');
  /** Gabarit choisi à la main ; null = le plus utile au compartiment affiché. */
  const [templateKind, setTemplateKind] = useState<DrillingTemplateKind | null>(null);
  const [bookletMode, setBookletMode] = useState<boolean>(false);

  const activePlan = plans.find((p) => p.moduleId === selectedModId) ?? plans[0];
  const method = resolveAssemblyMethod(config);
  const tabs = [...TEMPLATE_TABS, ...JOINERY_TABS[method]];
  const hasHinges = (activePlan?.hingeCups.length ?? 0) > 0;
  // Sans choix valable : les charnières si le compartiment en a, sinon le gabarit d'assemblage du mode choisi.
  const activeKind: DrillingTemplateKind =
    tabs.find((t) => t.id === templateKind)?.id ?? (hasHinges ? 'hinge_35' : JOINERY_TABS[method][0].id);

  const activeThicknessMm =
    activeKind === 'hinge_35'
      ? config.frontThicknessMm
      : activeKind === 'dowels_8'
        ? config.hiddenThicknessMm
        : config.visibleThicknessMm;

  const svgString = useMemo(() => {
    if (!activePlan) return '';
    return generate1To1DrillingSvg(activePlan, activeKind, activeThicknessMm);
  }, [activePlan, activeKind, activeThicknessMm]);

  const bookletPages = useMemo(
    () => generateAllDrillingTemplatePages(config),
    [config],
  );

  const svgDataUri = useMemo(() => {
    if (!svgString) return '';
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  }, [svgString]);

  if (!activePlan) return null;

  const downloadSvgTemplate = () => {
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    triggerBlobDownload(blob, `gabarit-1-1-${activeKind}-${activePlan.moduleId}.svg`);
  };

  const print1To1Pdf = (useBooklet = false) => {
    if (useBooklet) setBookletMode(true);
    document.body.dataset.printMode = 'templates';
    const reset = () => {
      delete document.body.dataset.printMode;
      window.removeEventListener('afterprint', reset);
    };
    window.addEventListener('afterprint', reset);
    window.setTimeout(() => {
      window.print();
    }, 60);
    window.setTimeout(reset, 2000);
  };

  const activeSpec = tabs.find((t) => t.id === activeKind)?.spec ?? '';
  // Une jonction en bas de la joue, une en haut sauf sur un coffre ou sous un plateau vissé au montage.
  const joints = activePlan.topJointYsMm ? 2 : 1;
  const joineryCard =
    method === 'excentriques'
      ? { label: 'Excentriques Ø15', value: `${activePlan.jointLayout.camsMm.length * joints} tiges / joue` }
      : method === 'vis_confirmat'
        ? { label: 'Vis confirmat 7×50', value: `${activePlan.jointLayout.screwsMm.length * joints} vis / joue` }
        : { label: 'Tourillons Ø8×30', value: `${activePlan.jointLayout.dowelsMm.length * joints} trous / joue` };

  return (
    <section
      id="section-gabarits-1-1"
      data-testid="drilling-templates-section"
      className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 space-y-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <div className="flex items-center gap-2">
            <Ruler className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
            <h2 className="text-base sm:text-lg font-bold text-zinc-950 dark:text-zinc-50">
              Gabarits d’assemblage &amp; plan de perçage à l’échelle 1:1
            </h2>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Imprimez sur feuille A4 à <strong>100 % (Taille réelle)</strong> : vérifiez la règle rouge de 100 mm exacts avant de pointer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBookletMode((b) => !b)}
            data-testid="btn-toggle-drilling-booklet"
            aria-pressed={bookletMode}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-lg transition-colors cursor-pointer ${
              bookletMode
                ? 'bg-amber-600 text-white border-amber-600'
                : 'text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Livret multi-pages ({bookletPages.length} p.)</span>
          </button>

          <button
            type="button"
            onClick={downloadSvgTemplate}
            data-testid="btn-download-drilling-svg"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>SVG 1:1 A4</span>
          </button>
          <button
            type="button"
            onClick={() => print1To1Pdf(bookletMode)}
            data-testid="btn-print-drilling-pdf"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 rounded-lg hover:opacity-90 transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{bookletMode ? `Imprimer Livret 1:1 (${bookletPages.length} p.)` : 'PDF Gabarit 1:1 (100%)'}</span>
          </button>
        </div>
      </div>

      {bookletMode ? (
        <div data-testid="drilling-booklet-pages" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {bookletPages.map((pg) => (
            <div
              key={pg.pageNumber}
              className="gabarit-a4-page bg-white border border-zinc-300 rounded-xl p-3 space-y-2 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 no-print">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-zinc-900 truncate">
                    P.{pg.pageNumber} · {pg.title}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">{pg.subtitle}</div>
                </div>
                {pg.spliceMark && (
                  <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded shrink-0">
                    {pg.spliceMark}
                  </span>
                )}
              </div>
              <img
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(pg.svg)}`}
                alt={pg.title}
                className="w-full h-auto block border border-zinc-200"
              />
            </div>
          ))}
        </div>
      ) : (
        <>
          {/* Module & Template selectors */}
          <div className="flex flex-col md:flex-row gap-3 items-start md:items-center justify-between no-print">
            <div className="flex flex-wrap items-center gap-1.5">
              {plans.map((p, idx) => (
                <button
                  key={p.moduleId}
                  type="button"
                  onClick={() => setSelectedModId(p.moduleId)}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    activePlan.moduleId === p.moduleId
                      ? 'bg-zinc-900 dark:bg-amber-600 text-white border-zinc-900 dark:border-amber-600'
                      : 'bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100'
                  }`}
                >
                  M{idx + 1} · {p.moduleName}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1 bg-zinc-100 dark:bg-zinc-800 p-1 rounded-lg">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`btn-template-${tab.id}`}
                  onClick={() => setTemplateKind(tab.id)}
                  aria-pressed={activeKind === tab.id}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                    activeKind === tab.id
                      ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Coordinates summary + live 1:1 A4 SVG preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-5 space-y-3 no-print">
              <div className="bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700 rounded-xl p-3.5 space-y-2">
                <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">{activeSpec}</div>
                <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg p-2">
                    <span className="text-zinc-500 block">{joineryCard.label}</span>
                    <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                      {joineryCard.value}
                    </span>
                  </div>
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg p-2">
                    <span className="text-zinc-500 block">Système 32 (Ø5)</span>
                    <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                      {activePlan.system32Holes.length} points (recul {activePlan.shelfRowsMm.front} mm)
                    </span>
                  </div>
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg p-2">
                    <span className="text-zinc-500 block">Cuvettes Ø35 mm</span>
                    <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                      {activePlan.hingeCups.filter((h) => h.diameterMm === 35).length} cuvettes
                    </span>
                  </div>
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg p-2">
                    <span className="text-zinc-500 block">Embases 32 mm</span>
                    <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                      {activePlan.hingePlateHoles.length} perçages Ø5
                    </span>
                  </div>
                </div>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-700 rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border-b border-zinc-200 dark:border-zinc-700 text-[11px] font-bold text-zinc-800 dark:text-zinc-100">
                  Table des cotes de perçage — {activePlan.moduleName} ({activePlan.widthMm}×{activePlan.heightMm}×{activePlan.depthMm} mm)
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800 text-[11px]">
                  {[
                    ...(activeKind === 'hinge_35'
                      ? [...activePlan.hingeCups, ...activePlan.hingePlateHoles]
                      : activeKind === 'system_32'
                        ? activePlan.system32Holes.slice(0, 14)
                        : activeKind === 'dowels_8'
                          ? activePlan.dowelHoles
                          : activePlan.joineryHoles),
                  ].map((h, i) => (
                    <div key={`${h.label}-${i}`} className="px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="text-zinc-700 dark:text-zinc-300 truncate">{h.label}</span>
                      <span className="font-mono text-zinc-950 dark:text-zinc-100 whitespace-nowrap">
                        X={h.xMm} · Y={h.yMm} · Ø{h.diameterMm} (P{h.depthMm})
                      </span>
                    </div>
                  ))}
                  {activeKind === 'hinge_35' && activePlan.hingeCups.length === 0 && (
                    <div className="px-3 py-3 text-zinc-500">
                      Ce compartiment n’a pas de charnière Ø35 mm (niche, tiroirs ou portes coulissantes) : le gabarit ci-contre ne sert que pour d’autres façades battantes.
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 flex justify-center bg-zinc-100/70 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-700 rounded-xl p-3 sm:p-4">
              <div className="gabarit-a4-page bg-white shadow-sm border border-zinc-300 rounded-sm overflow-hidden max-w-[440px] w-full">
                <img
                  src={svgDataUri}
                  alt={`Gabarit de perçage 1:1 A4 — ${activePlan.moduleName}`}
                  className="w-full h-auto block select-none"
                />
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
