import { useMemo, useRef } from 'react';
import { Archive, Download, FileCode2, FileJson, Printer, QrCode, Wrench } from 'lucide-react';
import { computeHardwareBom, getMainLinearWidthMm, isTopScrewedOnSite, moduleTopSlopeDeg, mountedDimensionsMm } from '../core/engine';
import { HARDWARE_SUPPLIERS_CATALOG, MATERIALS_CATALOG, SUPPLIERS_CATALOG } from '../core/materials';
import { computeInteractiveNesting } from '../core/nesting';
import { splitCutListByStock } from '../core/offcuts';
import { buildCutlistCsv } from '../core/zipExport';
import {
  buildWorkshopLabels,
  encodeQrMatrix,
  generateWorkshopLabelsHtml,
} from '../core/workshopLabels';
import type { BoardLayout, CostBreakdown, CutPiece, FurnitureConfig } from '../core/types';
import { IkeaStepIllustration, type IkeaStepId } from './IkeaNoticeIllustrations';
import { escapeHtml } from '../core/escape';
import { slidingDoorNoticeStep } from '../core/slidingDoors';
import { triggerBlobDownload } from '../lib/browserStorage';
import { joineryNoticeTexts, resolveAssemblyMethod } from '../core/assembly';
import { AssemblyEstimateCard } from './AssemblyEstimateCard';

interface CutlistAndNoticeSectionProps {
  config: FurnitureConfig;
  cutList: CutPiece[];
  cost: CostBreakdown;
  nestingBoards?: BoardLayout[];
  onDownloadZip?: () => void;
  activeStepFilter?: string | null;
}

function QrMatrixSvg({ payload, sizePx = 68 }: { payload: string; sizePx?: number }) {
  const matrix = useMemo(() => encodeQrMatrix(payload), [payload]);
  const n = matrix.length;
  const qz = 2;
  const total = n + qz * 2;
  return (
    <svg
      width={sizePx}
      height={sizePx}
      viewBox={`0 0 ${total} ${total}`}
      shapeRendering="crispEdges"
      className="bg-white border border-zinc-200 rounded shrink-0"
      aria-label={`QR code ${payload}`}
    >
      <rect x={0} y={0} width={total} height={total} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((dark, c) =>
          dark ? <rect key={`${r}-${c}`} x={c + qz} y={r + qz} width={1} height={1} fill="#111827" /> : null,
        ),
      )}
    </svg>
  );
}

function triggerPrintMode(mode: 'cutlist' | 'notice' | 'labels' | 'all') {
  document.body.dataset.printMode = mode;
  const reset = () => {
    delete document.body.dataset.printMode;
    window.removeEventListener('afterprint', reset);
  };
  window.addEventListener('afterprint', reset);
  window.print();
  // Fallback reset if browser/headless skips afterprint
  window.setTimeout(reset, 1500);
}

export function CutlistAndNoticeSection({
  config,
  cutList,
  cost,
  nestingBoards,
  onDownloadZip,
  activeStepFilter = null,
}: CutlistAndNoticeSectionProps) {
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const mounted = mountedDimensionsMm(config);
  const totalW = mounted.widthMm;
  const bom = computeHardwareBom(config, cutList, cost);

  const woodSupplier = SUPPLIERS_CATALOG[config.selectedSupplier] ?? SUPPLIERS_CATALOG.leroy_merlin;
  const hwSupplier =
    config.selectedHardwareSupplier !== 'same_as_wood'
      ? HARDWARE_SUPPLIERS_CATALOG[config.selectedHardwareSupplier]
      : null;

  const stockBoardsCount = (nestingBoards ?? []).filter((b) => b.fromStock).length;

  // Bon de commande : ce qui se débite dans une chute en stock y reste écrit, mais à part.
  const { toOrder, onStock } = useMemo(() => splitCutListByStock(cutList, nestingBoards ?? []), [cutList, nestingBoards]);
  const orderRows = [...toOrder.map((row) => ({ row, inStock: false })), ...onStock.map((row) => ({ row, inStock: true }))];
  const toOrderQty = toOrder.reduce((acc, r) => acc + r.qty, 0);
  const cutToSize = cost.cutToSize === true;
  const boardsLabel = cutToSize ? 'découpe à la cote' : `${bom.totalBoards} panneau${bom.totalBoards > 1 ? 'x' : ''}`;

  const downloadCsvOrder = () => {
    const csv = buildCutlistCsv(toOrder, config, cost, [], (hwSupplier ?? woodSupplier).name);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, `commande-decoupe-${totalW}mm.csv`);
  };

  const downloadJson = () => {
    const payload = JSON.stringify({ config, cutList, cost, hardwareBom: bom }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    triggerBlobDownload(blob, `projet-meuble-${totalW}mm.json`);
  };

  const downloadStandaloneNoticeHtml = () => {
    const container = noticeRef.current;
    if (!container) return;
    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.no-print').forEach((el) => el.remove());

    const html = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Notice de montage — ${escapeHtml(config.projectName)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #18181b; background: #ffffff; margin: 24px auto; max-width: 1020px; padding: 0 20px; line-height: 1.45; }
    h1, h2, h3, h4 { margin: 0 0 8px 0; }
    .grid { display: grid; gap: 14px; }
    .notice-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; margin-top: 16px; }
    article { border: 1px solid #d4d4d8; border-radius: 10px; padding: 14px; background: #fafafa; break-inside: avoid; }
    svg { width: 100%; height: auto; max-height: 155px; display: block; margin-bottom: 10px; background: #fff; border: 1px solid #e4e4e7; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
    th, td { border-bottom: 1px solid #e4e4e7; padding: 6px 8px; text-align: left; }
    ul { margin: 6px 0 0 18px; padding: 0; font-size: 12px; }
    .checklist-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin: 14px 0 20px; }
    .checklist-box { border: 1px solid #d4d4d8; border-radius: 10px; padding: 12px; background: #f9fafb; }
    @media print { body { margin: 8mm; } }
  </style>
</head>
<body>
  ${clone.innerHTML}
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    triggerBlobDownload(blob, `notice-montage-${totalW}mm.html`);
  };

  const visMat = MATERIALS_CATALOG[config.visibleMaterialId];
  const frontMat = MATERIALS_CATALOG[config.frontMaterialId];
  const hidMat = MATERIALS_CATALOG[config.hiddenMaterialId];

  const backLabel =
    config.backPanelType === 'none'
      ? 'absent sur cette configuration'
      : config.backPanelType === 'hdf_3mm'
        ? 'HDF 3 mm cloué'
        : 'fond plein structurel';

  const baseLabel =
    config.baseStyle === 'patins'
      ? 'patins feutre'
      : config.baseStyle === 'plinthe'
        ? 'plinthe en retrait'
        : config.baseStyle === 'pieds_bois'
          ? 'pieds compas bois'
          : config.baseStyle === 'pieds_epingle'
            ? 'pieds épingle acier'
            : 'fixation murale suspendue';

  const hasStruts = bom.gasStrutPairs > 0;
  const hasDrawers = bom.drawerSlidePairs > 0;
  const hasHinges = bom.hingeCount > 0;
  const hasLed = bom.ledKitsCount > 0;
  const slidingStep = slidingDoorNoticeStep(config, cutList, bom);
  const hasFlapStays = bom.flapStaysPairs > 0;
  const hasLid = cutList.some((p) => p.code.endsWith('-C'));
  // Étape 05 : seulement si une façade se ferre ou coulisse sur des tiroirs ; les vantaux ont leur étape.
  const hasFrontStep = hasHinges || hasDrawers || hasStruts || hasFlapStays;
  const joinFr = (items: string[]) =>
    items.length > 1 ? `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}` : (items[0] ?? '');
  const frontWords = [
    hasHinges ? 'charnières' : null,
    hasDrawers ? 'coulisses' : null,
    hasStruts ? 'vérins' : null,
    hasFlapStays ? 'compas' : null,
  ].filter((w): w is string => w !== null);
  const frontPieces = [
    cutList.some((p) => /-P(2.*)?$/.test(p.code)) ? 'portes M*-P / M*-P2' : null,
    hasDrawers ? 'tiroirs M*-TF/TC' : null,
    hasLid ? 'couvercle ou abattant M*-C' : null,
  ].filter((w): w is string => w !== null);
  // Modules posés au sol : seuls à recevoir un piétement (les muraux ont leur rail).
  const groundCount = config.modules.filter((m) => m.level !== 'upper_wall').length;
  const wallCount = config.modules.length - groundCount;
  const groundW = getMainLinearWidthMm(config);

  const slopedTopCodes = config.modules.flatMap((m, i) => (isTopScrewedOnSite(m, config) ? [`M${i + 1}-H`] : []));
  const slopeScrews = bom.items.find((it) => it.id === 'slope_screws');
  const steepTop = config.modules.some((m) => moduleTopSlopeDeg(m, config) > 35);
  const slopedDividers = config.modules.some((m) => isTopScrewedOnSite(m, config) && m.interior.verticalDividers > 0);
  const sideCodes = config.modules.map((_, i) => `M${i + 1}-J`).join(', ');
  const bottomCodes = config.modules.map((_, i) => `M${i + 1}-F`).join(', ');
  const backCodes = config.modules.map((_, i) => `M${i + 1}-D`).join(', ');
  // Étapes 1 et 2 adaptées au mode d'assemblage (tourillons, excentriques ou vis confirmat).
  const joinery = joineryNoticeTexts(
    resolveAssemblyMethod(config),
    { dowels: bom.dowels8x30Qty, cams: bom.camLocksQty ?? 0, screws: bom.confirmatScrewsQty ?? 0 },
    { visibleMm: config.visibleThicknessMm, hiddenMm: config.hiddenThicknessMm },
  );

  const assemblySteps: Array<{
    num: IkeaStepId;
    /** Numéro affiché s'il diffère de l'illustration (vantaux coulissants sans autre façade). */
    displayNum?: string;
    title: string;
    piecesUsed: string;
    hardwareUsed: string;
    body: string;
    tip: string;
  }> = [
    {
      num: '01',
      title: joinery.title,
      piecesUsed: `${cutToSize ? `${toOrderQty} pièces livrées à la cote` : `${bom.totalCutPieces} pièces issues de ${boardsLabel}`}${stockBoardsCount > 0 ? ` et ${stockBoardsCount} chute${stockBoardsCount > 1 ? 's' : ''} en stock` : ''} (${sideCodes}…)`,
      hardwareUsed: joinery.hardwareUsed,
      body: `Identifiez et classez chaque pièce par repère : structure visible en ${visMat.name} (${config.visibleThicknessMm} mm), façades en ${frontMat.name} (${config.frontThicknessMm} mm) et zones internes en ${hidMat.name} (${config.hiddenThicknessMm} mm). ${joinery.drillingSentence}${slopedTopCodes.length > 0 ? ` Ne percez pas ${slopedTopCodes.length > 1 ? 'les plateaux rampants' : 'le plateau rampant'} ${slopedTopCodes.join(', ')} : vissage au montage (étape 2).` : ''}`,
      tip: joinery.tip,
    },
    {
      num: '02',
      title: 'Montage des caissons & équerrage à 90°',
      piecesUsed: `${[sideCodes, bottomCodes, ...slopedTopCodes].join(', ')}, traverses M*-T${config.backPanelType !== 'none' ? ` + fonds ${backCodes}` : ''}`,
      hardwareUsed: `${config.modules.length * 14} vis bois 4×35 mm${bom.backNailsOrScrewsQty > 0 ? ` · ${bom.backNailsOrScrewsQty} vis/pointes fond` : ''}${slopeScrews ? ` · ${slopeScrews.qty} vis bois 5×60 mm (plateau rampant)` : ''}`,
      body: `${config.modules.some((m) => m.slopeEnabled) ? 'Étiquettes : joue #1 ou JG à gauche, joue #2 ou JD à droite.' : 'Étiquettes : joue #1 à gauche, joue #2 à droite.'} ${joinery.carcassSentence}${slopedTopCodes.length > 0 ? ` Plateau rampant (${slopedTopCodes.join(', ')}) : présentez-le entre les joues, tracez son épaisseur puis vissez-le à travers chaque joue (3 vis 5 × 60 mm, avant-trou Ø3 mm), foret et vis inclinés comme le plateau, dans son épaisseur : d’équerre à la joue, la vis ressortirait par sa face.${steepTop ? ' Pente forte : vissez plutôt un tasseau contre chaque joue, sous le plateau.' : ''}` : ''} Fixez le panneau supérieur (hors coffre) puis plaquez le fond arrière (${backLabel}). Vérifiez impérativement que les deux diagonales du caisson soient égales (A = B).`,
      tip: 'Un caisson parfaitement d’équerre garantit des façades alignées sans frottement.',
    },
    {
      num: '03',
      title: 'Séparateurs, tablettes & câblage interne',
      piecesUsed: `Séparateurs M*-S, tablettes M*-E`,
      hardwareUsed: `${bom.shelfPegs5mmQty} taquets Ø5 mm${hasLed ? ` · ${bom.ledKitsCount} kit(s) LED 2700K` : ''}`,
      body: `Fixez les séparateurs verticaux en respectant les portées prévues.${slopedDividers ? ' Sous un plateau rampant vissé, vissez-le aussi dans chaque séparateur, par le dessus et d’aplomb (2 vis 5 × 60 mm, avant-trou Ø3 mm).' : ''} Percez au gabarit Ø5 mm (profondeur 10 mm) aux hauteurs désirées pour poser les taquets d’étagère.${hasLed ? ' Collez et câblez les profilés LED sous la face supérieure avant de fermer.' : ''}${config.modules.some((m) => m.constraints.cableAccess) ? ' Réalisez les perçages passe-câbles Ø60 mm sur les fonds concernés.' : ''}`,
      tip: 'Utilisez une butée de profondeur (ruban adhésif sur foret Ø5 mm) pour ne pas traverser les joues.',
    },
    {
      num: '04',
      title: 'Piétement, mise à niveau & liaison modules',
      piecesUsed:
        config.baseStyle === 'plinthe'
          ? 'Plinthes BASE-PL + caissons assemblés'
          : groundCount > 0
            ? `${groundCount} caisson${groundCount > 1 ? 's' : ''} au sol (${groundW} mm)${wallCount > 0 ? ` + ${wallCount} mur${wallCount > 1 ? 'aux' : 'al'}` : ''}`
            : `${wallCount} caisson${wallCount > 1 ? 's' : ''} mur${wallCount > 1 ? 'aux' : 'al'}`,
      hardwareUsed:
        [
          bom.legsOrPadsCount > 0
            ? `${bom.legsOrPadsCount} ${config.baseStyle === 'suspendu' ? 'équerres murales' : 'pieds/patins'}`
            : null,
          bom.interModuleBoltsQty > 0 ? `${bom.interModuleBoltsQty} vis M6 inter-caissons` : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Rails de suspension',
      body: `${
        config.baseStyle === 'suspendu' || groundCount === 0
          ? 'Fixez les platines ou rails muraux dans un support porteur, bien de niveau.'
          : `Fixez votre piétement (${baseLabel}, hauteur ${config.baseHeightMm} mm) sous les caissons posés au sol.${wallCount > 0 ? ' Les modules muraux se posent ensuite sur leur rail.' : ''}`
      } ${
        bom.interModuleBoltsQty > 0
          ? `Alignez les modules${groundCount > 1 ? ` du sol sur ${groundW} mm` : ''} au niveau à bulle, maintenez-les avec des serre-joints puis solidarisez les joues adjacentes par vis douilles M6.`
          : 'Contrôlez l’aplomb au niveau à bulle dans les deux sens.'
      }`,
      tip: 'Serrez les vis inter-caissons à l’avant et à l’arrière pour éliminer tout jour entre modules.',
    },
    ...(hasFrontStep
      ? [
          {
            num: '05' as const,
            title: `Pose des façades : ${joinFr(frontWords)}`,
            piecesUsed: `Façades : ${joinFr(frontPieces)}`,
            hardwareUsed: [
              hasHinges ? `${bom.hingeCount} charnières Ø35` : null,
              hasDrawers ? `${bom.drawerSlidePairs} paires coulisses` : null,
              hasStruts ? `${bom.gasStrutPairs} paires vérins` : null,
              hasFlapStays ? `${bom.flapStaysPairs} compas` : null,
              bom.handlesCount > 0 ? `${bom.handlesCount} poignées` : null,
              bom.pushLatchesCount > 0 ? `${bom.pushLatchesCount} push-open` : null,
              slidingStep ? `${bom.slidingDoorKitsCount} kit(s) coulissant(s), voir 05b` : null,
            ]
              .filter(Boolean)
              .join(' · '),
            body: [
              hasHinges ? 'Percez les cuvettes Ø35 mm (profondeur 12,5 mm) au dos des façades ferrées.' : null,
              hasDrawers ? 'Montez les coulisses télescopiques bien de niveau, à 13 mm de jeu par côté.' : null,
              hasHinges
                ? `Réglez les trois vis de chaque charnière (hauteur, profondeur, latéral) pour conserver un jeu régulier de ${config.gapMm} mm sur tout le pourtour.`
                : `Réglez les façades pour conserver un jeu régulier de ${config.gapMm} mm sur tout le pourtour.`,
              hasStruts ? 'Ajustez la tension des vérins à gaz : le couvercle doit tenir ouvert sans claquer.' : null,
              hasFlapStays ? 'Fixez les compas de chaque côté de l’abattant et vérifiez qu’il s’arrête à l’horizontale.' : null,
            ]
              .filter(Boolean)
              .join(' '),
            tip: `Glissez des cales cartonnées de ${config.gapMm} mm sous chaque façade pendant le serrage final.`,
          },
        ]
      : []),
    ...(slidingStep
      ? [{ num: '05b' as const, ...(hasFrontStep ? {} : { displayNum: '05' }), ...slidingStep }]
      : []),
    {
      num: '06',
      title: 'Finition protectrice & contrôle des charges',
      piecesUsed: 'Ensemble du meuble monté',
      hardwareUsed: `Huile / cire bois · contrôle charge max (${Math.max(...config.modules.map((m) => m.constraints.loadTargetKg))} kg/module)`,
      body: `Dépoussiérez minutieusement et appliquez deux couches fines d’huile dure ou cire mate sur les essences brutes (${visMat.category === 'bois_massif' ? visMat.name : 'essuyer le surplus après 15 min'}). Vérifiez le serrage de toute la quincaillerie avant mise en charge progressive.`,
      tip:
        hasHinges || hasStruts
          ? `Resserrez les vis des ${joinFr([hasHinges ? 'charnières' : null, hasStruts ? 'vérins' : null].filter((w): w is string => w !== null))} après 48 h d’utilisation.`
          : slidingStep
            ? 'Contrôlez le réglage des roulettes après 48 h d’utilisation.'
            : 'Contrôlez le serrage général après 48 h d’utilisation.',
    },
  ];

  // Summarize panels required by zone/material
  const panelSummary = new Map<string, { name: string; format: string; count: number; thicknessMm: number }>();
  // À la cote, le fournisseur livre des pièces : elles sont comptées par matériau, sans format de panneau.
  for (const p of cutToSize ? toOrder : []) {
    const key = `${p.materialId}-${p.thicknessMm}`;
    const existing = panelSummary.get(key);
    if (existing) existing.count += p.qty;
    else panelSummary.set(key, { name: p.materialName, format: 'Pièces à la cote', count: p.qty, thicknessMm: p.thicknessMm });
  }
  for (const b of cutToSize ? [] : cost.packedBoards) {
    const key = `${b.materialId}-${b.thicknessMm}`;
    const existing = panelSummary.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      panelSummary.set(key, {
        name: b.materialName,
        format: `${b.boardLengthMm} × ${b.boardWidthMm} mm`,
        count: 1,
        thicknessMm: b.thicknessMm,
      });
    }
  }

  const baseShareUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';

  const resolvedBoards = useMemo(
    () => nestingBoards ?? computeInteractiveNesting(config, cutList, woodSupplier),
    [nestingBoards, config, cutList, woodSupplier],
  );

  const workshopLabels = useMemo(
    () => buildWorkshopLabels(config, cutList, resolvedBoards, baseShareUrl),
    [config, cutList, resolvedBoards, baseShareUrl],
  );

  const downloadWorkshopLabelsHtml = () => {
    const html = generateWorkshopLabelsHtml(config, workshopLabels);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    triggerBlobDownload(blob, `etiquettes-atelier-qr-${totalW}mm.html`);
  };

  return (
    <section id="notice-montage" className="space-y-6">
      {/* 1. Cutlist & Merchant Order Table */}
      <div
        id="section-commande-decoupe"
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 lg:p-8 space-y-5 print-break-inside-avoid"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Bon de commande magasin / site marchand · {woodSupplier.name}
            </div>
            <h2 className="text-xl lg:text-2xl font-bold text-zinc-900 dark:text-zinc-50 mt-0.5">
              Liste de découpe &amp; commande ({toOrderQty} pièce{toOrderQty > 1 ? 's' : ''} à commander · {boardsLabel}
              {stockBoardsCount > 0 ? ` + ${stockBoardsCount} chute${stockBoardsCount > 1 ? 's' : ''} en stock` : ''})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={downloadCsvOrder}
              data-testid="btn-export-csv"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV Commande</span>
            </button>
            <button
              type="button"
              onClick={downloadJson}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>JSON</span>
            </button>
            <button
              type="button"
              onClick={() => triggerPrintMode('cutlist')}
              data-testid="btn-print-cutlist"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>PDF Liste de découpe</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-50 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border-b border-zinc-200 dark:border-zinc-700">
                <th className="py-3 px-3.5 font-semibold">Repère</th>
                <th className="py-3 px-3.5 font-semibold">Compartiment</th>
                <th className="py-3 px-3.5 font-semibold">Désignation</th>
                <th className="py-3 px-3.5 font-semibold">Matériau</th>
                <th className="py-3 px-3.5 font-semibold text-right">Qté</th>
                <th className="py-3 px-3.5 font-semibold text-right">Cotes (mm)</th>
                <th className="py-3 px-3.5 font-semibold">Remarque</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {orderRows.map(({ row, inStock }, idx) => (
                <tr
                  key={`${row.code}-${idx}`}
                  data-stock={inStock || undefined}
                  className={
                    inStock
                      ? 'bg-emerald-50 dark:bg-emerald-950/30'
                      : 'hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40'
                  }
                >
                  <td className="py-2.5 px-3.5 font-mono font-semibold text-zinc-900 dark:text-zinc-100">{row.code}</td>
                  <td className="py-2.5 px-3.5 text-zinc-700 dark:text-zinc-300">{row.moduleName}</td>
                  <td className="py-2.5 px-3.5 font-medium text-zinc-900 dark:text-zinc-100">{row.partName}</td>
                  <td className="py-2.5 px-3.5 text-zinc-600 dark:text-zinc-400">{row.materialName}</td>
                  <td className="py-2.5 px-3.5 font-mono font-semibold text-right tabular-nums text-zinc-900 dark:text-zinc-100">{row.qty}</td>
                  <td className="py-2.5 px-3.5 font-mono font-semibold text-right tabular-nums text-zinc-900 dark:text-zinc-100">
                    {row.lengthMm} × {row.widthMm} × {row.thicknessMm}
                  </td>
                  {inStock ? (
                    <td className="py-2.5 px-3.5 font-semibold text-emerald-900 dark:text-emerald-300">
                      À ne pas commander : à débiter dans vos chutes en stock
                    </td>
                  ) : (
                    <td className="py-2.5 px-3.5 text-zinc-500 dark:text-zinc-400">{row.note}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 2. Standalone IKEA-style Illustrated Assembly Notice */}
      <div
        id="section-notice-ikea"
        ref={noticeRef}
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 lg:p-8 space-y-6 print-page-break"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-5">
          <div>
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Notice de montage illustrée · Format IKEA pas-à-pas
            </div>
            <h2 className="text-xl lg:text-2xl font-bold text-zinc-900 dark:text-zinc-50 mt-0.5">
              Guide d’assemblage — {config.projectName}
            </h2>
            <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 mt-1 tabular-nums">
              Dimensions montées : {mounted.widthMm} × {mounted.depthMm} × {mounted.heightMm} mm · Masse {cost.estimatedWeightKg} kg ·{' '}
              2 personnes conseillées
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={downloadStandaloneNoticeHtml}
              data-testid="btn-download-notice-html"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Télécharger Notice (.html)</span>
            </button>
            <button
              type="button"
              onClick={() => triggerPrintMode('notice')}
              data-testid="btn-print-notice"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>PDF Notice de montage</span>
            </button>
          </div>
        </div>

        <AssemblyEstimateCard config={config} cutList={cutList} cost={cost} />

        {/* Upfront Checklist: Tools, Panels, Screws & Hardware */}
        <div className="space-y-3" data-testid="notice-upfront-checklist">
          <div className="flex items-center gap-2 text-sm font-bold text-zinc-900 dark:text-zinc-100">
            <Wrench className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
            <span>Rappel avant montage : outillage, panneaux, visserie &amp; quincaillerie</span>
          </div>

          <div className="checklist-grid grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Tools */}
            <div className="checklist-box border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 bg-zinc-50/70 dark:bg-zinc-800/40 space-y-2">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">Outillage requis</div>
              <ul className="space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300 list-disc pl-4">
                {bom.tools.map((tool, i) => (
                  <li key={i}>{tool}</li>
                ))}
              </ul>
            </div>

            {/* Panels & Boards */}
            <div className="checklist-box border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 bg-zinc-50/70 dark:bg-zinc-800/40 space-y-2">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">
                {cutToSize
                  ? `Pièces livrées à la cote (${toOrderQty})`
                  : `Panneaux à utiliser (${bom.totalBoards} plateaux → ${toOrderQty} pièces)`}
              </div>
              <div className="space-y-2 text-xs">
                {Array.from(panelSummary.values()).map((pan, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 border-b border-zinc-200/80 dark:border-zinc-800 pb-1.5">
                    <div>
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100">{pan.name}</div>
                      <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                        {pan.format} · ép. {pan.thicknessMm} mm
                      </div>
                    </div>
                    <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100 tabular-nums shrink-0">×{pan.count}</span>
                  </div>
                ))}
                {stockBoardsCount > 0 && (
                  <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                    + {stockBoardsCount} chute{stockBoardsCount > 1 ? 's' : ''} de votre stock (voir le calepinage)
                  </div>
                )}
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-0.5">
                  Fournisseur panneaux : <strong className="text-zinc-800 dark:text-zinc-200">{woodSupplier.name}</strong>
                </div>
              </div>
            </div>

            {/* Exact Screws & Hardware Count */}
            <div className="checklist-box border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 bg-zinc-50/70 dark:bg-zinc-800/40 space-y-2">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">
                Visserie &amp; Quincaillerie ({hwSupplier ? hwSupplier.name : woodSupplier.name})
              </div>
              <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800 text-xs max-h-56 overflow-y-auto pr-1">
                {bom.items.map((item) => (
                  <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{item.label}</div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{item.spec}</div>
                    </div>
                    <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100 tabular-nums shrink-0">
                      {item.qty} {item.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 6 Detailed IKEA Illustrated Steps */}
        <div className="notice-cards grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {assemblySteps.map((step) => {
            const stepNumber = step.displayNum ?? step.num;
            const isHighlighted = Boolean(activeStepFilter) && step.num.startsWith(String(activeStepFilter).padStart(2, '0'));
            return (
              <article
                key={step.num}
                id={`notice-step-${step.num}`}
                className={`border rounded-xl p-4 flex flex-col justify-between gap-3 print-break-inside-avoid transition-colors ${
                  isHighlighted
                    ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30 ring-2 ring-amber-400/50'
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/30'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-zinc-900 dark:bg-amber-600 text-white font-mono text-xs font-bold">
                      {stepNumber}
                    </span>
                    <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate">{step.hardwareUsed}</span>
                  </div>

                  <IkeaStepIllustration
                    assemblyMethod={resolveAssemblyMethod(config)}
                    step={step.num}
                    modulesCount={config.modules.length}
                    hasStruts={hasStruts}
                    hasDrawers={hasDrawers}
                    hasHinges={hasHinges}
                    hasLed={hasLed}
                    baseLabel={baseLabel}
                  />

                  <div>
                    <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">{step.title}</h3>
                    <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">{step.piecesUsed}</div>
                  </div>

                  <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">{step.body}</p>
                </div>

                <div className="text-[11px] text-zinc-600 dark:text-zinc-300 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg px-2.5 py-2">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">Astuce atelier :</span> {step.tip}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* 3. Printable Workshop QR Sticker Sheet */}
      <div
        id="section-etiquettes-atelier"
        data-testid="workshop-labels-section"
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 lg:p-8 space-y-5 print-page-break"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              <QrCode className="w-3.5 h-3.5" />
              <span>Repérage post-découpe · Étiquettes autocollantes A4 (3 colonnes)</span>
            </div>
            <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-50 mt-0.5">
              Planche d’étiquettes d’atelier QR ({workshopLabels.length} pièces)
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {onDownloadZip && (
              <button
                type="button"
                onClick={onDownloadZip}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer whitespace-nowrap"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Tout exporter (.ZIP)</span>
              </button>
            )}
            <button
              type="button"
              onClick={downloadWorkshopLabelsHtml}
              data-testid="btn-download-labels-html"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 cursor-pointer whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Planche A4 (.html)</span>
            </button>
            <button
              type="button"
              onClick={() => triggerPrintMode('labels')}
              data-testid="btn-print-labels"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>PDF Étiquettes</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {workshopLabels.map((lbl) => (
            <div
              key={lbl.uid}
              data-testid={`workshop-label-${lbl.uid}`}
              className="border border-zinc-300 dark:border-zinc-700 rounded-xl p-3 bg-zinc-50/70 dark:bg-zinc-800/40 flex items-center justify-between gap-3 print-break-inside-avoid"
            >
              <div className="min-w-0 space-y-1 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded bg-zinc-900 dark:bg-amber-600 text-white">
                    {lbl.uid}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                    {lbl.fromStock ? 'Chute' : 'Pan.'} #{lbl.boardNumber}
                  </span>
                  {lbl.bevelNote && (
                    <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                      {lbl.bevelNote}
                    </span>
                  )}
                </div>

                <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {lbl.partName} · <span className="font-normal text-zinc-500">{lbl.moduleName}</span>
                </div>

                <div className="font-mono text-[11px] font-bold text-zinc-800 dark:text-zinc-200 tabular-nums">
                  {lbl.dimsLabel} · Ep. {lbl.thicknessMm} mm
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-600 dark:text-zinc-400">
                  <span>{lbl.materialName}</span>
                  {lbl.grainDirection === 'horizontal' && (
                    <span className="font-semibold text-amber-800 dark:text-amber-300">→ Fil</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 pt-0.5 text-[10px] font-mono">
                  <span className="text-zinc-500">Chants :</span>
                  {(['top', 'bottom', 'left', 'right'] as const).map((side) => {
                    const active = lbl.edgeSides[side];
                    const short = side === 'top' ? 'H' : side === 'bottom' ? 'B' : side === 'left' ? 'G' : 'D';
                    return (
                      <span
                        key={side}
                        className={`px-1 rounded border ${
                          active
                            ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-amber-600 dark:border-amber-600 font-bold'
                            : 'border-zinc-300 dark:border-zinc-700 text-zinc-400'
                        }`}
                      >
                        {short}
                      </span>
                    );
                  })}
                  <span className="ml-auto text-zinc-500">Étape {lbl.assemblyStep}</span>
                </div>
              </div>

              <QrMatrixSvg payload={lbl.qrPayload} sizePx={68} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
