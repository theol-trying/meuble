import { useMemo, useState } from 'react';
import { Download, Printer, Ruler } from 'lucide-react';
import {
  computeModuleDrillingPlans,
  generate1To1DrillingSvg,
  type DrillingTemplateKind,
} from '../core/drilling';
import type { FurnitureConfig } from '../core/types';

interface DrillingTemplatesSectionProps {
  config: FurnitureConfig;
}

const TEMPLATE_TABS: Array<{ id: DrillingTemplateKind; label: string; spec: string }> = [
  {
    id: 'hinge_35',
    label: 'Charnière Ø35 mm & Embase',
    spec: 'Cuvette Ø35 mm (K=5 mm · centre 22,5 mm) + embase 32 mm (recul 37 mm)',
  },
  {
    id: 'system_32',
    label: 'Crémaillère Système 32',
    spec: 'Perçages Ø5 mm au pas vertical de 32 mm · recul chant 37 mm',
  },
  {
    id: 'dowels_8',
    label: 'Tourillons Ø8×30 mm',
    spec: 'Centrage mi-épaisseur sur chants · entraxes 32 / 96 / 128 mm',
  },
];

export function DrillingTemplatesSection({ config }: DrillingTemplatesSectionProps) {
  const plans = useMemo(() => computeModuleDrillingPlans(config), [config]);
  const [selectedModId, setSelectedModId] = useState<string>(() => plans[0]?.moduleId ?? '');
  const [templateKind, setTemplateKind] = useState<DrillingTemplateKind>('hinge_35');

  const activePlan = plans.find((p) => p.moduleId === selectedModId) ?? plans[0];

  const activeThicknessMm =
    templateKind === 'hinge_35'
      ? config.frontThicknessMm
      : templateKind === 'system_32'
        ? config.visibleThicknessMm
        : config.hiddenThicknessMm;

  const svgString = useMemo(() => {
    if (!activePlan) return '';
    return generate1To1DrillingSvg(activePlan, templateKind, activeThicknessMm);
  }, [activePlan, templateKind, activeThicknessMm]);

  const svgDataUri = useMemo(() => {
    if (!svgString) return '';
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  }, [svgString]);

  if (!activePlan) return null;

  const downloadSvgTemplate = () => {
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gabarit-1-1-${templateKind}-${activePlan.moduleId}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const print1To1Pdf = () => {
    document.body.dataset.printMode = 'templates';
    const reset = () => {
      delete document.body.dataset.printMode;
      window.removeEventListener('afterprint', reset);
    };
    window.addEventListener('afterprint', reset);
    window.print();
    window.setTimeout(reset, 1500);
  };

  const activeSpec = TEMPLATE_TABS.find((t) => t.id === templateKind)?.spec ?? '';

  return (
    <section
      id="section-gabarits-1-1"
      data-testid="drilling-templates-section"
      className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 space-y-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <div className="flex items-center gap-2">
            <Ruler className="w-4 h-4 text-zinc-700" />
            <h2 className="text-base sm:text-lg font-bold text-zinc-950">
              Gabarits d’assemblage &amp; plan de perçage à l’échelle 1:1
            </h2>
          </div>
          <p className="text-xs text-zinc-500 mt-0.5">
            Imprimez sur feuille A4 à <strong>100 % (Taille réelle)</strong> : vérifiez la règle rouge de 100 mm exacts avant de pointer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadSvgTemplate}
            data-testid="btn-download-drilling-svg"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-800 bg-zinc-100 border border-zinc-200 rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>SVG 1:1 A4</span>
          </button>
          <button
            type="button"
            onClick={print1To1Pdf}
            data-testid="btn-print-drilling-pdf"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>PDF Gabarit 1:1 (100%)</span>
          </button>
        </div>
      </div>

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
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
              }`}
            >
              M{idx + 1} · {p.moduleName}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1 bg-zinc-100 p-1 rounded-lg">
          {TEMPLATE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`btn-template-${tab.id}`}
              onClick={() => setTemplateKind(tab.id)}
              className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                templateKind === tab.id
                  ? 'bg-white text-zinc-950 shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-950'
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
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 space-y-2">
            <div className="text-xs font-bold text-zinc-900">{activeSpec}</div>
            <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
              <div className="bg-white border border-zinc-200 rounded-lg p-2">
                <span className="text-zinc-500 block">Tourillons Ø8×30</span>
                <span className="font-mono font-bold text-zinc-900">
                  {activePlan.dowelHoles.length} trous / joue
                </span>
              </div>
              <div className="bg-white border border-zinc-200 rounded-lg p-2">
                <span className="text-zinc-500 block">Système 32 (Ø5)</span>
                <span className="font-mono font-bold text-zinc-900">
                  {activePlan.system32Holes.length} points (37 mm)
                </span>
              </div>
              <div className="bg-white border border-zinc-200 rounded-lg p-2">
                <span className="text-zinc-500 block">Cuvettes Ø35 mm</span>
                <span className="font-mono font-bold text-zinc-900">
                  {activePlan.hingeCups.filter((h) => h.diameterMm === 35).length} cuvettes
                </span>
              </div>
              <div className="bg-white border border-zinc-200 rounded-lg p-2">
                <span className="text-zinc-500 block">Embases 32 mm</span>
                <span className="font-mono font-bold text-zinc-900">
                  {activePlan.hingePlateHoles.length} perçages Ø5
                </span>
              </div>
            </div>
          </div>

          <div className="border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-3 py-2 bg-zinc-50 border-b border-zinc-200 text-[11px] font-bold text-zinc-800">
              Table des cotes de perçage — {activePlan.moduleName} ({activePlan.widthMm}×{activePlan.heightMm}×{activePlan.depthMm} mm)
            </div>
            <div className="max-h-64 overflow-y-auto divide-y divide-zinc-100 text-[11px]">
              {[
                ...(templateKind === 'hinge_35'
                  ? [...activePlan.hingeCups, ...activePlan.hingePlateHoles]
                  : templateKind === 'system_32'
                    ? activePlan.system32Holes.slice(0, 14)
                    : activePlan.dowelHoles),
              ].map((h, i) => (
                <div key={`${h.label}-${i}`} className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-zinc-700 truncate">{h.label}</span>
                  <span className="font-mono text-zinc-950 whitespace-nowrap">
                    X={h.xMm} · Y={h.yMm} · Ø{h.diameterMm} (P{h.depthMm})
                  </span>
                </div>
              ))}
              {templateKind === 'hinge_35' && activePlan.hingeCups.length === 0 && (
                <div className="px-3 py-3 text-zinc-500">
                  Ce compartiment est une niche ou un bloc tiroirs sans charnière Ø35 mm — le gabarit ci-contre reste utilisable pour percer des façades standards.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 flex justify-center bg-zinc-100/70 border border-zinc-200 rounded-xl p-3 sm:p-4">
          <div className="gabarit-a4-page bg-white shadow-sm border border-zinc-300 rounded-sm overflow-hidden max-w-[440px] w-full">
            <img
              src={svgDataUri}
              alt={`Gabarit de perçage 1:1 A4 — ${activePlan.moduleName}`}
              className="w-full h-auto block select-none"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
