import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Download, FileSpreadsheet, FileText, ShoppingCart, Truck, X } from 'lucide-react';
import {
  buildGroupedCounterHtml,
  buildGroupedCutlistCsv,
  buildGroupedOrder,
  buildGroupedSupplierFile,
  type GrainLockByZone,
  type GroupedOrder,
} from '../core/groupedOrder';
import { createZipArchive } from '../core/zipExport';
import type { SavedProject, SupplierId, SupplierProfile } from '../core/types';
import { useBackdropClose } from '../hooks/useBackdropClose';
import { triggerBlobDownload } from '../lib/browserStorage';

interface GroupedOrderModalProps {
  projects: SavedProject[];
  /** Fournisseurs avec les prix personnels de l'utilisateur déjà appliqués. */
  suppliers: Record<SupplierId, SupplierProfile>;
  defaultSupplierId: SupplierId;
  /** Trait de scie du projet ouvert, commun à toute la commande. */
  kerfMm: number;
  grainLockByZone?: GrainLockByZone;
  /** L'utilisateur a des chutes en stock actives : la commande groupée ne les prend pas en compte. */
  stockIgnored?: boolean;
  onClose: () => void;
}

const eur = (v: number) => `${v.toFixed(2)} €`;
const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

type DownloadKind = 'csv' | 'html' | 'ilicut' | 'tosize' | 'boutique_bois' | 'zip';

function buildFiles(order: GroupedOrder, base: string) {
  return {
    csv: { name: `${base}-liste-decoupe.csv`, type: 'text/csv;charset=utf-8', content: buildGroupedCutlistCsv(order) },
    html: { name: `${base}-bon-comptoir.html`, type: 'text/html;charset=utf-8', content: buildGroupedCounterHtml(order) },
    ilicut: { name: `${base}-ilicut-import.csv`, type: 'text/csv;charset=utf-8', content: buildGroupedSupplierFile(order, 'ilicut') },
    tosize: { name: `${base}-tosize-liste.txt`, type: 'text/plain;charset=utf-8', content: buildGroupedSupplierFile(order, 'tosize') },
    boutique_bois: {
      name: `${base}-la-boutique-du-bois.txt`,
      type: 'text/plain;charset=utf-8',
      content: buildGroupedSupplierFile(order, 'boutique_bois'),
    },
  };
}

export function GroupedOrderModal({
  projects,
  suppliers,
  defaultSupplierId,
  kerfMm,
  grainLockByZone,
  stockIgnored = false,
  onClose,
}: GroupedOrderModalProps) {
  const supplierIds = Object.keys(suppliers) as SupplierId[];
  const [supplierId, setSupplierId] = useState<SupplierId>(
    suppliers[defaultSupplierId] ? defaultSupplierId : supplierIds[0],
  );
  const supplier = suppliers[supplierId] ?? suppliers[supplierIds[0]];
  const order = useMemo(
    () => buildGroupedOrder(projects, supplier, { kerfMm, grainLockByZone }),
    [projects, supplier, kerfMm, grainLockByZone],
  );

  const backdrop = useBackdropClose(onClose);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Vraie fenêtre de dialogue : focus à l'ouverture, Échap, Tab gardé dans la fenêtre, focus rendu à la fermeture.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = panelRef.current.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, []);

  const download = (kind: DownloadKind) => {
    const base = `commande-groupee-${order.projects.length}-meubles`;
    const files = buildFiles(order, base);
    if (kind === 'zip') {
      const bytes = createZipArchive([
        { path: '01-Bon-Comptoir-Groupe.html', content: files.html.content },
        { path: '02-Liste-Decoupe-Groupee.csv', content: files.csv.content },
        { path: '03-commande-fournisseur/ilicut-import.csv', content: files.ilicut.content },
        { path: '03-commande-fournisseur/tosize-liste.txt', content: files.tosize.content },
        { path: '03-commande-fournisseur/la-boutique-du-bois.txt', content: files.boutique_bois.content },
      ]);
      triggerBlobDownload(new Blob([bytes.slice().buffer], { type: 'application/zip' }), `${base}.zip`);
      return;
    }
    const file = files[kind];
    triggerBlobDownload(new Blob([file.content], { type: file.type }), file.name);
  };

  const { grouped, separate } = order;
  const oversized = order.cutToSize ? 0 : order.boards.reduce((acc, b) => acc + b.pieces.filter((p) => p.outOfBounds).length, 0);
  const saving = Math.abs(order.savingEur) < 0.05 ? 0 : order.savingEur;
  const cutLabel = order.cutToSize ? 'Façonnage (à la pièce)' : 'Coupes';
  const detailRows: Array<{ label: string; a: number; b: number }> = [
    { label: 'Bois & panneaux', a: separate.woodEur, b: grouped.woodEur },
    { label: cutLabel, a: separate.cutServiceEur, b: grouped.cutServiceEur },
    { label: 'Chants', a: separate.edgeBandingEur, b: grouped.edgeBandingEur },
    { label: 'Quincaillerie', a: separate.hardwareEur, b: grouped.hardwareEur },
    { label: 'Finition', a: separate.finishEur, b: grouped.finishEur },
  ];
  const deltaCell = (a: number, b: number) => {
    const d = Math.round((b - a) * 100) / 100;
    if (Math.abs(d) < 0.05) return <span className="text-zinc-400">identique</span>;
    return (
      <span className={d < 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
        {d > 0 ? '+' : ''}
        {eur(d)}
      </span>
    );
  };

  const th = 'px-2 py-1.5 text-left font-semibold';
  const td = 'px-2 py-1.5';
  const btn =
    'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer';

  return (
    <div
      className="fixed inset-0 z-[60] bg-zinc-950/60 flex items-center justify-center p-3 sm:p-6 no-print"
      data-testid="grouped-order-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="grouped-order-title"
      aria-describedby="grouped-order-desc"
      {...backdrop}
    >
      <div
        ref={panelRef}
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <ShoppingCart className="w-5 h-5 mt-0.5 text-zinc-800 dark:text-zinc-200 shrink-0" />
            <div className="min-w-0">
              <h2 id="grouped-order-title" className="text-base font-bold text-zinc-950 dark:text-zinc-50">
                Commande groupée — {order.projects.length} meubles
              </h2>
              <p id="grouped-order-desc" className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Une seule liste de débit et un calepinage commun : les chutes d’un meuble servent à un autre. Trait de
                scie {order.kerfMm} mm (projet ouvert) · projets dans leur dernière version enregistrée.
              </p>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Fermer la commande groupée"
            className="p-2 rounded-lg text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1 text-xs text-zinc-800 dark:text-zinc-200">
          <label className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Fournisseur du bois</span>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value as SupplierId)}
              data-testid="grouped-order-supplier"
              className="px-2.5 py-1.5 bg-zinc-50 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
            >
              {supplierIds.map((id) => (
                <option key={id} value={id}>
                  {suppliers[id].name}
                  {suppliers[id].pricingMode === 'cut_to_size' ? ' (découpe à la cote)' : ''}
                </option>
              ))}
            </select>
          </label>

          {/* Synthèse */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" data-testid="grouped-order-summary">
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3">
              <div className="text-[10px] uppercase tracking-wide text-zinc-500">Panneaux</div>
              <div className="text-lg font-bold text-zinc-950 dark:text-zinc-50">{grouped.boardsCount}</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                au lieu de {separate.boardsCount} commandés séparément
                {order.boardsSaved > 0 && (
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    {' '}
                    · {order.boardsSaved} en moins
                  </span>
                )}
              </div>
              {order.cutToSize && (
                <div className="text-[10px] text-zinc-500 mt-1">Découpe à la cote : facturée à la pièce, pas au panneau.</div>
              )}
            </div>
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3">
              <div className="text-[10px] uppercase tracking-wide text-zinc-500">Total TTC groupé</div>
              <div className="text-lg font-bold text-zinc-950 dark:text-zinc-50">{eur(grouped.totalEur)}</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">séparément : {eur(separate.totalEur)}</div>
            </div>
            <div
              className={`rounded-xl border p-3 ${
                saving > 0
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30'
                  : saving < 0
                    ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30'
                    : 'border-zinc-200 dark:border-zinc-800'
              }`}
            >
              <div className="text-[10px] uppercase tracking-wide text-zinc-500">Économie</div>
              <div className="text-lg font-bold text-zinc-950 dark:text-zinc-50">{saving === 0 ? 'Aucune' : eur(saving)}</div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
                {saving < 0
                  ? supplier.freeCutsThreshold > 0
                    ? 'Le regroupement coûte un peu plus : les coupes gratuites ne comptent qu’une fois par commande.'
                    : 'Le regroupement coûte un peu plus : davantage de coupes pour ces panneaux.'
                  : order.cutToSize
                    ? 'Prix à la pièce : regrouper économise surtout la livraison.'
                    : `${order.mixedBoardsCount} panneau${order.mixedBoardsCount > 1 ? 'x' : ''} partagé${order.mixedBoardsCount > 1 ? 's' : ''} entre plusieurs meubles.`}
              </div>
            </div>
          </div>
          {order.deliverySavedEur > 0 && (
            <p className="flex items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-300">
              <Truck className="w-3.5 h-3.5 shrink-0" />
              <span>
                Livraison : une seule ({eur(order.deliveryEur)}) au lieu de {order.projects.length}, soit{' '}
                {eur(order.deliverySavedEur)} de moins si vous vous faites livrer (hors totaux).
              </span>
            </p>
          )}

          {stockIgnored && (
            <p className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
              Vos chutes en stock ne sont pas prises en compte dans la commande groupée : panneaux et prix sont calculés
              sans elles.
            </p>
          )}

          {oversized > 0 && (
            <p className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-[11px] text-red-800 dark:text-red-200">
              {oversized} pièce{oversized > 1 ? 's' : ''} plus grande{oversized > 1 ? 's' : ''} que le panneau de ce fournisseur
              (dans le sens du fil) : voir les alertes du projet concerné et le bon de comptoir.
            </p>
          )}

          {/* Par projet */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11px]" data-testid="grouped-order-projects">
              <caption className="text-left text-xs font-bold text-zinc-900 dark:text-zinc-100 pb-2">
                Chaque meuble commandé seul
              </caption>
              <thead className="bg-zinc-100 dark:bg-zinc-800">
                <tr>
                  <th scope="col" className={th}>Repère</th>
                  <th scope="col" className={th}>Meuble</th>
                  <th scope="col" className={`${th} text-right`}>Pièces</th>
                  <th scope="col" className={`${th} text-right`}>Panneaux</th>
                  <th scope="col" className={`${th} text-right`}>Bois + coupes</th>
                  <th scope="col" className={`${th} text-right`}>Chants</th>
                  <th scope="col" className={`${th} text-right`}>Quincaillerie</th>
                  <th scope="col" className={`${th} text-right`}>Total</th>
                </tr>
              </thead>
              <tbody>
                {order.projects.map((p) => (
                  <tr key={p.prefix} className="border-b border-zinc-100 dark:border-zinc-800">
                    <td className={`${td} font-mono font-bold`}>{p.prefix}-</td>
                    <td className={td}>{p.label}</td>
                    <td className={`${td} text-right font-mono`}>{p.piecesCount}</td>
                    <td className={`${td} text-right font-mono`}>{p.cost.boardsCount}</td>
                    <td className={`${td} text-right font-mono`}>{eur(p.cost.totalWoodEur + p.cost.cutServiceEur)}</td>
                    <td className={`${td} text-right font-mono`}>{eur(p.cost.edgeBandingEur)}</td>
                    <td className={`${td} text-right font-mono`}>{eur(p.cost.hardwareEur)}</td>
                    <td className={`${td} text-right font-mono`}>{eur(p.cost.totalProjectEur)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold">
                <tr className="border-b border-zinc-200 dark:border-zinc-700">
                  <th scope="row" colSpan={2} className={`${td} text-left`}>Séparément</th>
                  <td className={`${td} text-right font-mono`}>{order.piecesCount}</td>
                  <td className={`${td} text-right font-mono`}>{separate.boardsCount}</td>
                  <td className={`${td} text-right font-mono`}>{eur(separate.woodEur + separate.cutServiceEur)}</td>
                  <td className={`${td} text-right font-mono`}>{eur(separate.edgeBandingEur)}</td>
                  <td className={`${td} text-right font-mono`}>{eur(separate.hardwareEur)}</td>
                  <td className={`${td} text-right font-mono`}>{eur(separate.totalEur)}</td>
                </tr>
                <tr className="text-zinc-950 dark:text-amber-400">
                  <th scope="row" colSpan={2} className={`${td} text-left`}>Commande groupée</th>
                  <td className={`${td} text-right font-mono`}>{order.piecesCount}</td>
                  <td className={`${td} text-right font-mono`}>{grouped.boardsCount}</td>
                  <td className={`${td} text-right font-mono`}>{eur(grouped.woodEur + grouped.cutServiceEur)}</td>
                  <td className={`${td} text-right font-mono`}>{eur(grouped.edgeBandingEur)}</td>
                  <td className={`${td} text-right font-mono`}>{eur(grouped.hardwareEur)}</td>
                  <td className={`${td} text-right font-mono`}>{eur(grouped.totalEur)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Détail du chiffrage */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <table className="w-full border-collapse text-[11px]">
              <caption className="text-left text-xs font-bold text-zinc-900 dark:text-zinc-100 pb-2">Détail du chiffrage</caption>
              <thead className="bg-zinc-100 dark:bg-zinc-800">
                <tr>
                  <th scope="col" className={th}>Poste</th>
                  <th scope="col" className={`${th} text-right`}>Séparément</th>
                  <th scope="col" className={`${th} text-right`}>Groupée</th>
                  <th scope="col" className={`${th} text-right`}>Écart</th>
                </tr>
              </thead>
              <tbody>
                {detailRows.map((r) => (
                  <tr key={r.label} className="border-b border-zinc-100 dark:border-zinc-800">
                    <th scope="row" className={`${td} text-left font-normal`}>{r.label}</th>
                    <td className={`${td} text-right font-mono`}>{eur(r.a)}</td>
                    <td className={`${td} text-right font-mono`}>{eur(r.b)}</td>
                    <td className={`${td} text-right font-mono`}>{deltaCell(r.a, r.b)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <th scope="row" className={`${td} text-left`}>Total TTC</th>
                  <td className={`${td} text-right font-mono`}>{eur(separate.totalEur)}</td>
                  <td className={`${td} text-right font-mono`}>{eur(grouped.totalEur)}</td>
                  <td className={`${td} text-right font-mono`}>{deltaCell(separate.totalEur, grouped.totalEur)}</td>
                </tr>
              </tbody>
            </table>

            <div className="space-y-2">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Calepinage commun</div>
              <ul className="space-y-1.5" data-testid="grouped-order-materials">
                {order.materials.map((m) => (
                  <li
                    key={`${m.materialId}-${m.thicknessMm}`}
                    className="flex items-center justify-between gap-2 border border-zinc-200 dark:border-zinc-800 rounded-lg px-2.5 py-1.5"
                  >
                    <span className="min-w-0">
                      <span className="font-semibold">{m.materialName}</span> {m.thicknessMm} mm
                      <span className="block text-[10px] text-zinc-500">
                        Panneau {m.boardLengthMm} × {m.boardWidthMm} mm
                        {!m.shared && ' · plans de chaque meuble gardés (pas mieux en commun)'}
                      </span>
                    </span>
                    <span className="font-mono text-right shrink-0">
                      <strong>{m.groupedBoards}</strong>
                      {m.groupedBoards < m.separateBoards && (
                        <span className="text-zinc-500"> au lieu de {m.separateBoards}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-[10px] text-zinc-500">
                Le plan de débit de chaque panneau, repères A-, B-… compris, figure dans le bon de comptoir.
              </p>
            </div>
          </div>

          {/* Téléchargements */}
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-4 space-y-2">
            <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Fichiers de la commande</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => download('html')} className={btn} data-testid="grouped-download-html">
                <FileText className="w-3.5 h-3.5" />
                <span>Bon de comptoir (.html)</span>
              </button>
              <button type="button" onClick={() => download('csv')} className={btn} data-testid="grouped-download-csv">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Liste de débit (.csv)</span>
              </button>
              <button type="button" onClick={() => download('ilicut')} className={btn}>
                <Download className="w-3.5 h-3.5" />
                <span>Ilicut (.csv)</span>
              </button>
              <button type="button" onClick={() => download('tosize')} className={btn}>
                <Download className="w-3.5 h-3.5" />
                <span>Tosize (.txt)</span>
              </button>
              <button type="button" onClick={() => download('boutique_bois')} className={btn}>
                <Download className="w-3.5 h-3.5" />
                <span>La Boutique du Bois (.txt)</span>
              </button>
              <button
                type="button"
                onClick={() => download('zip')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white rounded-lg hover:opacity-90 cursor-pointer"
                data-testid="grouped-download-zip"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Tout télécharger (.zip)</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
