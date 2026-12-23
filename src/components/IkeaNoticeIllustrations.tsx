import type { AssemblyMethod } from '../core/types';

export type IkeaStepId = '01' | '02' | '03' | '04' | '05' | '05b' | '06';

interface IkeaStepIllustrationProps {
  step: IkeaStepId;
  modulesCount: number;
  hasStruts: boolean;
  hasDrawers: boolean;
  hasHinges: boolean;
  hasLed: boolean;
  baseLabel: string;
  assemblyMethod: AssemblyMethod;
}

/** Loupe de l'étape 1 : la ferrure du mode d'assemblage choisi, posée dans la coupe du panneau. */
const STEP1_JOINERY: Record<AssemblyMethod, { alt: string; size: string; caption: string }> = {
  tourillons: { alt: 'tourillons', size: 'Ø8×30 mm', caption: 'Ø3 mm avant-trous · colle D3' },
  excentriques: { alt: 'excentriques', size: 'Boîtier Ø15', caption: 'Boîtiers Ø15 à 24 mm du chant · sans colle' },
  vis_confirmat: { alt: 'vis confirmat', size: '7×50 mm', caption: 'Foret étagé Ø5 / Ø7 / Ø10 · sans colle' },
};

function Step1Fitting({ method }: { method: AssemblyMethod }) {
  if (method === 'excentriques') {
    return (
      <>
        {/* Boîtier vu de dessus, tige engagée par le chant */}
        <circle cx="212" cy="50" r="10" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.6" />
        <line x1="205" y1="50" x2="219" y2="50" stroke="#18181b" strokeWidth="1.6" />
        <line x1="212" y1="43" x2="212" y2="57" stroke="#18181b" strokeWidth="1.6" />
        <rect x="203" y="68" width="18" height="14" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.3" />
        <line x1="180" y1="79" x2="203" y2="79" stroke="#18181b" strokeWidth="2.4" />
      </>
    );
  }
  if (method === 'vis_confirmat') {
    return (
      <>
        {/* Vis à tête fraisée et gros filet */}
        <polygon points="204,36 220,36 216,42 208,42" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
        <rect x="209" y="42" width="6" height="18" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
        {[46, 50, 54, 58].map((y) => (
          <line key={y} x1="206" y1={y + 1.5} x2="218" y2={y - 1.5} stroke="#18181b" strokeWidth="1.1" />
        ))}
        <line x1="212" y1="62" x2="212" y2="75" stroke="#18181b" strokeWidth="1.6" />
        <polyline points="208,71 212,76 216,71" fill="none" stroke="#18181b" strokeWidth="1.6" />
      </>
    );
  }
  return (
    <>
      {/* Dowel descending into hole */}
      <rect x="206" y="39" width="12" height="22" rx="2" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.6" />
      <line x1="209" y1="43" x2="209" y2="57" stroke="#18181b" strokeWidth="0.9" />
      <line x1="215" y1="43" x2="215" y2="57" stroke="#18181b" strokeWidth="0.9" />
      {/* Down arrow */}
      <line x1="212" y1="62" x2="212" y2="75" stroke="#18181b" strokeWidth="1.6" />
      <polyline points="208,71 212,76 216,71" fill="none" stroke="#18181b" strokeWidth="1.6" />
    </>
  );
}

export function IkeaStepIllustration({
  step,
  modulesCount,
  hasStruts,
  hasDrawers,
  hasHinges,
  hasLed,
  baseLabel,
  assemblyMethod,
}: IkeaStepIllustrationProps) {
  if (step === '01') {
    return (
      <svg
        viewBox="0 0 280 150"
        className="w-full h-36 bg-white border border-zinc-200 rounded-lg"
        role="img"
        aria-label={`Illustration IKEA étape 1 : contrôle des panneaux et ${STEP1_JOINERY[assemblyMethod].alt}`}
      >
        {/* Stack of boards with dimension ticks */}
        <polygon points="24,86 128,64 154,76 50,98" fill="#f4f4f5" stroke="#18181b" strokeWidth="1.7" />
        <polygon points="24,96 128,74 154,86 50,108" fill="#ffffff" stroke="#18181b" strokeWidth="1.7" />
        <polygon points="24,106 128,84 154,96 50,118" fill="#fafafa" stroke="#18181b" strokeWidth="1.7" />
        <text x="26" y="64" fontSize="9.5" fontFamily="monospace" fontWeight="700" fill="#18181b">
          M1-J ×2
        </text>
        <line x1="58" y1="67" x2="70" y2="75" stroke="#18181b" strokeWidth="1.2" />
        {/* Loupe sur la ferrure d'assemblage */}
        <circle cx="212" cy="72" r="46" fill="#fafafa" stroke="#18181b" strokeWidth="1.8" />
        <line x1="150" y1="78" x2="167" y2="75" stroke="#18181b" strokeWidth="1.3" strokeDasharray="3 2" />
        {/* Board edge cross section inside loupe */}
        <rect x="180" y="68" width="64" height="22" fill="#ffffff" stroke="#18181b" strokeWidth="1.6" />
        <Step1Fitting method={assemblyMethod} />
        <text x="212" y="106" textAnchor="middle" fontSize="9" fontFamily="monospace" fontWeight="700" fill="#18181b">
          {STEP1_JOINERY[assemblyMethod].size}
        </text>
        <text x="24" y="136" fontSize="9" fontFamily="sans-serif" fontWeight="700" fill="#18181b">
          {STEP1_JOINERY[assemblyMethod].caption}
        </text>
      </svg>
    );
  }

  if (step === '02') {
    return (
      <svg
        viewBox="0 0 280 150"
        className="w-full h-36 bg-white border border-zinc-200 rounded-lg"
        role="img"
        aria-label="Illustration IKEA étape 2 : montage du caisson et contrôle d'équerrage"
      >
        {/* Isometric open carcass */}
        <polygon points="56,36 168,36 168,112 56,112" fill="#fafafa" stroke="#18181b" strokeWidth="1.7" />
        {/* Back panel / diagonals */}
        <line x1="56" y1="36" x2="168" y2="112" stroke="#52525b" strokeWidth="1.2" strokeDasharray="4 3" />
        <line x1="168" y1="36" x2="56" y2="112" stroke="#52525b" strokeWidth="1.2" strokeDasharray="4 3" />
        {/* Set-square at bottom left corner */}
        <polygon points="56,112 86,112 56,82" fill="none" stroke="#18181b" strokeWidth="1.7" />
        <text x="61" y="106" fontSize="9" fontFamily="monospace" fontWeight="700" fill="#18181b">
          90°
        </text>
        {/* Screw driver callout */}
        <line x1="34" y1="54" x2="53" y2="54" stroke="#18181b" strokeWidth="1.6" />
        <polyline points="49,50 54,54 49,58" fill="none" stroke="#18181b" strokeWidth="1.6" />
        <text x="14" y="48" fontSize="9" fontFamily="monospace" fontWeight="700" fill="#18181b">
          4×35
        </text>
        {/* Equality check badge */}
        <rect x="184" y="44" width="80" height="58" rx="6" fill="#fafafa" stroke="#18181b" strokeWidth="1.5" />
        <text x="224" y="64" textAnchor="middle" fontSize="11" fontFamily="monospace" fontWeight="700" fill="#18181b">
          A = B
        </text>
        <text x="224" y="80" textAnchor="middle" fontSize="8.5" fontFamily="sans-serif" fill="#3f3f46">
          Diagonales
        </text>
        <text x="224" y="92" textAnchor="middle" fontSize="8.5" fontFamily="sans-serif" fill="#3f3f46">
          identiques
        </text>
        <text x="56" y="136" fontSize="9" fontFamily="sans-serif" fontWeight="700" fill="#18181b">
          Caisson + traverse + fond arrière
        </text>
      </svg>
    );
  }

  if (step === '03') {
    return (
      <svg
        viewBox="0 0 280 150"
        className="w-full h-36 bg-white border border-zinc-200 rounded-lg"
        role="img"
        aria-label="Illustration IKEA étape 3 : séparateurs, taquets et ruban LED"
      >
        {/* Carcass bay with divider + shelf */}
        <rect x="30" y="28" width="128" height="88" fill="#ffffff" stroke="#18181b" strokeWidth="1.7" />
        <line x1="94" y1="28" x2="94" y2="116" stroke="#18181b" strokeWidth="2.2" />
        {/* Shelf sliding down onto pegs */}
        <rect x="34" y="66" width="56" height="8" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
        <rect x="98" y="66" width="56" height="8" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
        {/* LED highlight bar under top */}
        {hasLed && (
          <>
            <line x1="36" y1="33" x2="152" y2="33" stroke="#18181b" strokeWidth="2.4" />
            <line x1="48" y1="37" x2="45" y2="43" stroke="#18181b" strokeWidth="1.1" />
            <line x1="94" y1="37" x2="94" y2="43" stroke="#18181b" strokeWidth="1.1" />
            <line x1="140" y1="37" x2="143" y2="43" stroke="#18181b" strokeWidth="1.1" />
          </>
        )}
        {/* Zoom circle on Ø5mm shelf peg */}
        <circle cx="214" cy="70" r="44" fill="#fafafa" stroke="#18181b" strokeWidth="1.7" />
        <line x1="158" y1="74" x2="170" y2="72" stroke="#18181b" strokeWidth="1.2" strokeDasharray="3 2" />
        <rect x="190" y="50" width="10" height="44" fill="#ffffff" stroke="#18181b" strokeWidth="1.4" />
        <rect x="200" y="68" width="16" height="7" rx="1.5" fill="#d4d4d8" stroke="#18181b" strokeWidth="1.4" />
        <rect x="202" y="58" width="38" height="9" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
        <line x1="224" y1="45" x2="224" y2="55" stroke="#18181b" strokeWidth="1.4" />
        <polyline points="220,52 224,56 228,52" fill="none" stroke="#18181b" strokeWidth="1.4" />
        <text x="193" y="106" fontSize="9" fontFamily="monospace" fontWeight="700" fill="#18181b">
          Taquet Ø5
        </text>
        <text x="30" y="136" fontSize="9" fontFamily="sans-serif" fontWeight="700" fill="#18181b">
          Séparateurs · tablettes{hasLed ? ' · ruban LED' : ''}
        </text>
      </svg>
    );
  }

  if (step === '04') {
    const boxes = Math.max(2, Math.min(4, modulesCount));
    const boxW = 148 / boxes;
    return (
      <svg
        viewBox="0 0 280 150"
        className="w-full h-36 bg-white border border-zinc-200 rounded-lg"
        role="img"
        aria-label="Illustration IKEA étape 4 : piétement et assemblage inter-caissons"
      >
        {/* Row of joined modules */}
        {Array.from({ length: boxes }).map((_, i) => (
          <g key={i}>
            <rect
              x={26 + i * boxW}
              y={44}
              width={boxW}
              height={54}
              fill="#ffffff"
              stroke="#18181b"
              strokeWidth="1.6"
            />
            {/* Legs / pads underneath */}
            <line x1={32 + i * boxW} y1={98} x2={30 + i * boxW} y2={114} stroke="#18181b" strokeWidth="2.4" />
            <line
              x1={26 + (i + 1) * boxW - 6}
              y1={98}
              x2={26 + (i + 1) * boxW - 4}
              y2={114}
              stroke="#18181b"
              strokeWidth="2.4"
            />
          </g>
        ))}
        {/* Clamping M6 bolt arrows between module 1 and 2 */}
        <line x1={26 + boxW - 14} y1={70} x2={26 + boxW + 14} y2={70} stroke="#18181b" strokeWidth="1.8" />
        <polyline
          points={`${26 + boxW - 9},66 ${26 + boxW - 14},70 ${26 + boxW - 9},74`}
          fill="none"
          stroke="#18181b"
          strokeWidth="1.5"
        />
        <polyline
          points={`${26 + boxW + 9},66 ${26 + boxW + 14},70 ${26 + boxW + 9},74`}
          fill="none"
          stroke="#18181b"
          strokeWidth="1.5"
        />
        {/* Spirit level on top */}
        <rect x="66" y="25" width="76" height="12" rx="2" fill="#fafafa" stroke="#18181b" strokeWidth="1.5" />
        <rect x="98" y="27" width="12" height="8" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.1" />
        <circle cx="104" cy="31" r="2" fill="#18181b" />
        {/* M6 bolt callout */}
        <rect x="190" y="42" width="74" height="58" rx="6" fill="#fafafa" stroke="#18181b" strokeWidth="1.5" />
        <text x="227" y="61" textAnchor="middle" fontSize="10" fontFamily="monospace" fontWeight="700" fill="#18181b">
          Vis M6
        </text>
        <text x="227" y="76" textAnchor="middle" fontSize="8.5" fontFamily="sans-serif" fill="#3f3f46">
          Jonction
        </text>
        <text x="227" y="88" textAnchor="middle" fontSize="8.5" fontFamily="sans-serif" fill="#3f3f46">
          inter-caissons
        </text>
        <text x="26" y="136" fontSize="9" fontFamily="sans-serif" fontWeight="700" fill="#18181b">
          {baseLabel} · mise à niveau
        </text>
      </svg>
    );
  }

  if (step === '05') {
    return (
      <svg
        viewBox="0 0 280 150"
        className="w-full h-36 bg-white border border-zinc-200 rounded-lg"
        role="img"
        aria-label="Illustration IKEA étape 5 : réglage des charnières, vérins et coulisses"
      >
        {/* Cabinet with hinged door + optional lifted lid & strut */}
        <rect x="24" y="48" width="66" height="66" fill="#ffffff" stroke="#18181b" strokeWidth="1.6" />
        {/* Swinging door */}
        <polygon points="24,48 64,62 64,124 24,114" fill="#f4f4f5" stroke="#18181b" strokeWidth="1.6" />
        {/* Swing arc */}
        <path d="M 88 112 Q 80 123 66 124" fill="none" stroke="#18181b" strokeWidth="1.3" strokeDasharray="3 2" />
        {hasStruts && (
          <g>
            {/* Lifted chest lid & connected gas strut */}
            <rect x="98" y="64" width="44" height="50" fill="#ffffff" stroke="#18181b" strokeWidth="1.5" />
            <polygon points="98,64 134,36 142,40 104,68" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.5" />
            <line x1="108" y1="86" x2="124" y2="51" stroke="#18181b" strokeWidth="2.2" />
            <circle cx="108" cy="86" r="2.2" fill="#18181b" />
            <circle cx="124" cy="51" r="2.2" fill="#18181b" />
          </g>
        )}
        {/* Hinge / Slide hardware diagram on right */}
        <circle cx="206" cy="70" r="42" fill="#fafafa" stroke="#18181b" strokeWidth="1.7" />
        {hasHinges ? (
          <>
            <circle cx="186" cy="70" r="9.5" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
            <rect x="194" y="64" width="36" height="12" fill="#ffffff" stroke="#18181b" strokeWidth="1.4" />
            <circle cx="206" cy="70" r="2.2" fill="#18181b" />
            <circle cx="221" cy="70" r="2.2" fill="#18181b" />
            <text x="206" y="96" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fontWeight="700" fill="#18181b">
              3 axes X/Y/Z
            </text>
          </>
        ) : hasDrawers ? (
          <>
            <rect x="176" y="64" width="60" height="11" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
            <line x1="180" y1="84" x2="232" y2="84" stroke="#18181b" strokeWidth="1.5" />
            <polyline points="227,80 233,84 227,88" fill="none" stroke="#18181b" strokeWidth="1.5" />
            <text x="206" y="99" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fontWeight="700" fill="#18181b">
              Coulisse
            </text>
          </>
        ) : (
          <text x="206" y="74" textAnchor="middle" fontSize="9" fontFamily="monospace" fontWeight="700" fill="#18181b">
            Jeu 3 mm
          </text>
        )}
        <text x="26" y="136" fontSize="9" fontFamily="sans-serif" fontWeight="700" fill="#18181b">
          {hasStruts ? 'Vérins + charnières · jeu régulier' : 'Charnières soft-close / coulisses'}
        </text>
      </svg>
    );
  }

  if (step === '05b') {
    return (
      <svg
        viewBox="0 0 280 150"
        className="w-full h-36 bg-white border border-zinc-200 rounded-lg"
        role="img"
        aria-label="Illustration étape 5b : vantaux coulissants sur double rail"
      >
        {/* Caisson de face, rail haut et rail bas */}
        <rect x="24" y="30" width="132" height="96" fill="#ffffff" stroke="#18181b" strokeWidth="1.6" />
        <rect x="28" y="34" width="124" height="7" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.2" />
        <rect x="28" y="116" width="124" height="6" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.2" />
        {/* Vantail arrière (gauche) et vantail avant (droite) qui se recouvrent */}
        <rect x="30" y="42" width="66" height="73" fill="#f4f4f5" stroke="#18181b" strokeWidth="1.4" />
        <rect x="84" y="42" width="66" height="73" fill="#ffffff" stroke="#18181b" strokeWidth="1.6" />
        <rect x="36" y="70" width="5" height="18" rx="2" fill="#d4d4d8" stroke="#18181b" strokeWidth="1" />
        <rect x="139" y="70" width="5" height="18" rx="2" fill="#d4d4d8" stroke="#18181b" strokeWidth="1" />
        {/* Flèche de coulissement */}
        <line x1="138" y1="100" x2="100" y2="100" stroke="#18181b" strokeWidth="1.6" />
        <polyline points="105,96 99,100 105,104" fill="none" stroke="#18181b" strokeWidth="1.6" />
        {/* Loupe : profil du double rail */}
        <circle cx="216" cy="72" r="42" fill="#fafafa" stroke="#18181b" strokeWidth="1.7" />
        <rect x="186" y="58" width="60" height="10" fill="#e4e4e7" stroke="#18181b" strokeWidth="1.4" />
        <line x1="206" y1="58" x2="206" y2="68" stroke="#18181b" strokeWidth="1.2" />
        <line x1="226" y1="58" x2="226" y2="68" stroke="#18181b" strokeWidth="1.2" />
        <rect x="193" y="68" width="8" height="26" fill="#f4f4f5" stroke="#18181b" strokeWidth="1.2" />
        <rect x="213" y="68" width="8" height="26" fill="#ffffff" stroke="#18181b" strokeWidth="1.2" />
        <text x="216" y="106" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fontWeight="700" fill="#18181b">
          2 voies
        </text>
        <text x="26" y="142" fontSize="9" fontFamily="sans-serif" fontWeight="700" fill="#18181b">
          Rails haut + bas · recouvrement au centre
        </text>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 280 150"
      className="w-full h-36 bg-white border border-zinc-200 rounded-lg"
      role="img"
      aria-label="Illustration IKEA étape 6 : finition huile et contrôle des charges"
    >
      {/* Completed furniture elevation */}
      <rect x="26" y="48" width="130" height="58" fill="#ffffff" stroke="#18181b" strokeWidth="1.7" />
      <line x1="70" y1="48" x2="70" y2="106" stroke="#18181b" strokeWidth="1.4" />
      <line x1="114" y1="48" x2="114" y2="106" stroke="#18181b" strokeWidth="1.4" />
      {/* Load arrows on top */}
      <line x1="56" y1="24" x2="56" y2="43" stroke="#18181b" strokeWidth="1.6" />
      <polyline points="52,39 56,44 60,39" fill="none" stroke="#18181b" strokeWidth="1.6" />
      <line x1="92" y1="24" x2="92" y2="43" stroke="#18181b" strokeWidth="1.6" />
      <polyline points="88,39 92,44 96,39" fill="none" stroke="#18181b" strokeWidth="1.6" />
      <line x1="128" y1="24" x2="128" y2="43" stroke="#18181b" strokeWidth="1.6" />
      <polyline points="124,39 128,44 132,39" fill="none" stroke="#18181b" strokeWidth="1.6" />
      {/* Checkmark & Oil brush card */}
      <circle cx="216" cy="70" r="38" fill="#fafafa" stroke="#18181b" strokeWidth="1.7" />
      <polyline points="198,70 211,83 235,57" fill="none" stroke="#18181b" strokeWidth="3.2" strokeLinecap="round" />
      <text x="26" y="136" fontSize="9" fontFamily="sans-serif" fontWeight="700" fill="#18181b">
        Finition protectrice · test charge OK
      </text>
    </svg>
  );
}
