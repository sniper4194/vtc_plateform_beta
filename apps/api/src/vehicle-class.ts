/**
 * Classement automatique des véhicules (document « Référentiel et classification des véhicules VTC », v0.1 du 29/11/2026,
 * fourni par l'utilisateur). Gammes du document : S1 Standard, S2 Comfort, S3 Business, S4 First Class, V1 Standard XL,
 * V2 Business Van, V3 First Class Van. Choix de l'utilisateur : on garde les 5 classes de HopCab (et leurs prix) ; chaque gamme
 * est rangée dans l'une d'elles (CLASS_MAP, à confirmer). Choix de l'utilisateur : « automatique sauf doute » ; au moindre
 * doute (modèle inconnu, variante ambiguë, véhicule trop ancien pour sa gamme, places insuffisantes, classe demandée différente),
 * le véhicule attend la décision de la tour et ne reçoit pas de course. Jamais de déclassement automatique (document, § 6).
 * Le catalogue reprend la liste de « modèles candidats » du document, non validée (aucune donnée récupérée chez un concurrent).
 */

export type ClassCode = "S1" | "S2" | "S3" | "S4" | "V1" | "V2" | "V3";
export type Category = "BERLINE" | "BUSINESS" | "VAN" | "GREEN" | "PRESTIGE";
export const CLASS_CODES: ClassCode[] = ["S1", "S2", "S3", "S4", "V1", "V2", "V3"];
export const CLASS_LABEL: Record<ClassCode, string> = {
  S1: "Standard", S2: "Comfort", S3: "Business", S4: "First Class", V1: "Standard XL", V2: "Business Van", V3: "First Class Van",
};

/** Texte : sans accents, minuscules, « + » → « plus », points et tirets retirés, espaces simples. */
export function normalize(s: string) {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\+/g, " plus ").replace(/[.\-_'’]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

const MAKE_ALIAS: Record<string, string> = {
  "mercedes": "mercedes benz", "mercedesbenz": "mercedes benz", "mb": "mercedes benz", "vw": "volkswagen", "rolls royce": "rollsroyce",
  "ds automobiles": "ds", "toyota motor": "toyota",
};
export const normalizeMake = (s: string) => { const n = normalize(s); return MAKE_ALIAS[n] ?? MAKE_ALIAS[n.replace(/ /g, "")] ?? n; };

/** Écritures courantes d'un même modèle : « E-Class » / « Classe E », « 5 Series » / « Série 5 ». */
export function normalizeModel(s: string) {
  // Avant le retrait des tirets, qui collerait « E-Class » en « eclass » et « Classe-E » en « classee ».
  const raw = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b([a-z]{1,3})[\s-]+class\b/g, "classe $1")
    .replace(/\bclasse[\s-]+([a-z]{1,3})\b/g, "classe $1")
    .replace(/\b(\d)[\s-]+series\b/g, "serie $1");
  return normalize(raw);
}

/** Catalogue initial (section 3 du document). Une ligne = marque | gamme | modèles séparés par des virgules. */
const CATALOG_TEXT = `
Toyota|S1|Corolla, Prius, C-HR
Renault|S1|Mégane, Arkana, Captur, Zoé
Peugeot|S1|308, 508, e-208, e-2008
Hyundai|S1|Ioniq, i30, Kona
Kia|S1|Niro, Ceed
Volkswagen|S1|Golf, Jetta
Citroën|S1|C4, ë-C4, C4 X
Dacia|S1|Jogger, Duster
Nissan|S1|Leaf, Qashqai
MG|S1|MG4, ZS, MG5
Skoda|S1|Octavia, Scala
BYD|S1|Dolphin, Atto 3
Ford|S1|Focus, Mondeo
Suzuki|S1|Swace, Vitara
Honda|S1|Civic, HR-V
Toyota|S2|Camry, RAV4, Mirai
Tesla|S2|Model 3, Model Y
Mercedes-Benz|S2|Classe C, CLA, GLB, GLC
BMW|S2|Série 3, Série 4, i4, X1, X3
Audi|S2|A4, A5, Q3, Q4 e-tron, Q5
Volkswagen|S2|Passat, Arteon, ID.4, ID.5
Skoda|S2|Superb, Enyaq
Hyundai|S2|Ioniq 5, Ioniq 6, Tucson
Kia|S2|EV6, Sportage, Optima
Lexus|S2|IS, NX, UX
Renault|S2|Austral, Rafale
Peugeot|S2|3008, 5008
Volvo|S2|S60, V60, XC40
DS|S2|DS 7, DS 9
BYD|S2|Seal, Seal U, Sealion 7
Polestar|S2|Polestar 2
Honda|S2|CR-V
Mazda|S2|CX-5, CX-60
Citroën|S2|C5 X, C5 Aircross
Mercedes-Benz|S3|Classe E, EQE, CLS
BMW|S3|Série 5, i5, Série 6
Audi|S3|A6, A7, A6 e-tron
Lexus|S3|ES, GS
Volvo|S3|S90, V90, XC60, XC90
Tesla|S3|Model S
Jaguar|S3|XF
Volkswagen|S3|ID.7
Genesis|S3|G80
Maserati|S3|Ghibli
Porsche|S3|Taycan, Panamera, Macan
Mercedes-Benz|S4|Classe S, EQS, Maybach Classe S
BMW|S4|Série 7, i7
Audi|S4|A8, A8 L
Lexus|S4|LS
Genesis|S4|G90
Bentley|S4|Flying Spur
Rolls-Royce|S4|Ghost, Phantom
Maserati|S4|Quattroporte
Porsche|S4|Panamera Executive
Volkswagen|V1|Multivan, Caravelle, Caddy Maxi, ID. Buzz
Renault|V1|Trafic, Grand Scénic
Peugeot|V1|Traveller, Rifter Long, 5008
Toyota|V1|Proace Verso, Highlander, Prius+
Citroën|V1|SpaceTourer, Grand C4 SpaceTourer
Ford|V1|Tourneo Custom, Galaxy
Opel|V1|Zafira Life, Combo Life XL
Hyundai|V1|Staria
Kia|V1|Carnival, Sorento, EV9
Dacia|V1|Jogger 7 places
Nissan|V1|Primastar
Fiat|V1|Ulysse, Scudo Combi
Mercedes-Benz|V2|Classe V, EQV, Vito Tourer haut de gamme
Volkswagen|V2|Multivan haut de gamme
Lexus|V2|LM
Toyota|V2|Alphard, Vellfire
Hyundai|V2|Staria Lounge
Renault|V2|Trafic SpaceClass
Ford|V2|Tourneo Custom Titanium X
Mercedes-Benz|V3|Classe V VIP, Sprinter VIP homologué
Lexus|V3|LM Executive
Toyota|V3|Alphard Executive Lounge
Volkswagen|V3|Multivan aménagé VIP
`;

export interface CatalogEntry { make: string; words: string[]; code: ClassCode; label: string }
export const CATALOG: CatalogEntry[] = CATALOG_TEXT.trim().split("\n").flatMap((line) => {
  const [make, code, models] = line.split("|");
  return models.split(",").map((m) => ({ make: normalizeMake(make), words: normalizeModel(m).split(" "), code: code as ClassCode, label: m.trim() }));
});

const envNum = (k: string, d: number) => { const v = Number(process.env[k]); return process.env[k] !== undefined && process.env[k] !== "" && Number.isFinite(v) ? v : d; };

/** Gamme → classe HopCab (à confirmer). VEHICLE_CLASS_MAP="S1=BERLINE,S2=BERLINE,…" pour changer. */
export function classMap(env = process.env): Record<ClassCode, Category> {
  const m: Record<ClassCode, Category> = { S1: "BERLINE", S2: "BERLINE", S3: "BUSINESS", S4: "PRESTIGE", V1: "VAN", V2: "VAN", V3: "VAN" };
  for (const part of (env.VEHICLE_CLASS_MAP ?? "").split(",")) {
    const [k, v] = part.split("=").map((s) => s?.trim().toUpperCase());
    if (CLASS_CODES.includes(k as ClassCode) && ["BERLINE", "BUSINESS", "VAN", "GREEN", "PRESTIGE"].includes(v)) m[k as ClassCode] = v as Category;
  }
  return m;
}

/** Âge maximal par gamme, en années (propositions commerciales du document, pas des obligations légales). */
export function maxAgeYears(code: ClassCode) {
  const d: Record<ClassCode, number> = { S1: 7, S2: 7, S3: 6, S4: 4, V1: 7, V2: 6, V3: 4 };
  return envNum(`VEHICLE_CLASS_MAX_AGE_${code}`, d[code]);
}

/** Places minimales (chauffeur compris) d'un van : 6, soit 5 passagers (document : V1 de 5 à 8 passagers). */
export const vanMinSeats = () => envNum("VEHICLE_VAN_MIN_SEATS", 6);

export interface ClassInput {
  make: string; model: string; seats: number; fuel?: "THERMAL" | "HYBRID" | "ELECTRIC" | null;
  firstRegistrationAt?: Date | null; collector?: boolean | null;
}
export interface ClassResult {
  /** Gamme reconnue (null : modèle inconnu ou ambigu). */
  code: ClassCode | null;
  /** Classe HopCab proposée (null si aucune ne peut être proposée). */
  category: Category | null;
  /** AUTO : appliquée sans intervention ; REVIEW : la tour doit trancher. */
  status: "AUTO" | "REVIEW";
  reasons: string[];
  /** Gammes possibles quand le modèle est ambigu. */
  candidates: ClassCode[];
}

/** Règle apprise par la tour pour un modèle (prioritaire sur le catalogue). */
export interface LearnedRule { make: string; model: string; code: ClassCode }

const isVan = (c: ClassCode) => c.startsWith("V");
const addYears = (d: Date, n: number) => { const x = new Date(d); x.setFullYear(x.getFullYear() + n); return x; };

/** Toutes les lignes du catalogue dont les mots apparaissent à la suite dans le modèle saisi. */
function matches(make: string, model: string[]) {
  const contains = (w: string[]) => model.some((_, i) => w.every((x, j) => model[i + j] === x));
  return CATALOG.filter((e) => e.make === make && contains(e.words));
}

/**
 * Gamme d'après la marque et le modèle : l'entrée la plus précise gagne ; si une variante plus précise existe dans une autre
 * gamme (« Classe V » / « Classe V VIP », « Panamera » / « Panamera Executive »), c'est un doute. Les places départagent
 * berline et van (« 5008 », « Jogger » / « Jogger 7 places »).
 */
export function matchCode(make: string, model: string, seats: number, learned: LearnedRule[] = []): { code: ClassCode | null; candidates: ClassCode[]; known: boolean } {
  const mk = normalizeMake(make), md = normalizeModel(model);
  const rule = learned.find((r) => normalizeMake(r.make) === mk && normalizeModel(r.model) === md);
  if (rule) return { code: rule.code, candidates: [rule.code], known: true };
  const words = md.split(" ");
  const found = matches(mk, words);
  if (!found.length) return { code: null, candidates: [], known: false };
  const best = Math.max(...found.map((e) => e.words.length));
  const top = found.filter((e) => e.words.length === best);
  // Variantes plus précises du même modèle (« classe v » → « classe v vip ») : la saisie ne permet pas de trancher.
  const longer = CATALOG.filter((e) => e.make === mk && e.words.length > best && top.some((t) => t.words.every((w, i) => e.words[i] === w)));
  let codes = [...new Set([...top, ...longer].map((e) => e.code))];
  if (codes.length > 1 && codes.some(isVan) && codes.some((c) => !isVan(c))) {
    const van = seats >= vanMinSeats();
    codes = codes.filter((c) => isVan(c) === van);
  }
  return { code: codes.length === 1 ? codes[0] : null, candidates: codes, known: true };
}

/**
 * Classe un véhicule. `requested` : classe choisie par la société (une demande, pas une décision) ; différente du calcul,
 * elle passe en revue. `now` sert au calcul de l'âge.
 */
export function classifyVehicle(v: ClassInput, opts: { requested?: Category | null; learned?: LearnedRule[]; now?: Date } = {}): ClassResult {
  const now = opts.now ?? new Date();
  const reasons: string[] = [];
  const m = matchCode(v.make, v.model, v.seats, opts.learned);
  if (!m.known) reasons.push("Modèle absent du catalogue : classe à choisir par la tour");
  else if (!m.code) reasons.push(`Variante à préciser (${m.candidates.map((c) => `${c} ${CLASS_LABEL[c]}`).join(" ou ")}) : finition ou aménagement à vérifier`);
  const code = m.code;
  let category: Category | null = null;
  if (code) {
    const map = classMap();
    category = map[code];
    // Électrique (pas hybride) dans les gammes Standard et Comfort : classe Électrique (GREEN) de HopCab.
    if (v.fuel === "ELECTRIC" && (code === "S1" || code === "S2")) category = "GREEN";
    if (isVan(code) && v.seats < vanMinSeats()) reasons.push(`Van déclaré avec ${v.seats} places (chauffeur compris) : au moins ${vanMinSeats()} attendues`);
    if (!v.collector) {
      const max = maxAgeYears(code);
      // Date absente : le contrôle d'admission (vehicle-rules.ts) la réclame déjà ; ce n'est pas un doute sur la classe.
      if (v.firstRegistrationAt && addYears(v.firstRegistrationAt, max) <= now) reasons.push(`Plus de ${max} ans pour la gamme ${CLASS_LABEL[code]} : pas de déclassement automatique, la tour décide`);
    }
  }
  // Gamme ambiguë mais même classe HopCab (Classe V : V2 ou V3 → Van) : proposition faite, la tour confirme.
  if (!code && m.candidates.length) {
    const map = classMap();
    const cats = [...new Set(m.candidates.map((x) => (v.fuel === "ELECTRIC" && (x === "S1" || x === "S2") ? "GREEN" : map[x])))];
    if (cats.length === 1) category = cats[0];
  }
  if (opts.requested && category && opts.requested !== category) reasons.push(`Classe demandée ${opts.requested}, classe calculée ${category}`);
  return {
    code, category: category ?? opts.requested ?? null,
    status: reasons.length ? "REVIEW" : "AUTO", reasons, candidates: m.candidates,
  };
}

type Db = { vehicleModelRule: { findMany(args?: any): Promise<{ make: string; model: string; code: string }[]> } };

/**
 * Champs de classement d'un véhicule à créer. `decidedBy` : la tour a choisi la classe elle-même (décision humaine, CONFIRMED) ;
 * sinon la classe choisie (société) n'est qu'une demande, confrontée au calcul.
 */
export async function classFields(db: Db, v: ClassInput & { category?: Category | null }, decidedBy?: string, now = new Date()) {
  const learned = (await db.vehicleModelRule.findMany()).filter((r) => CLASS_CODES.includes(r.code as ClassCode)) as LearnedRule[];
  const r = classifyVehicle(v, { requested: decidedBy ? null : v.category ?? null, learned, now });
  if (decidedBy && v.category) {
    return { category: v.category, classCode: r.code, classStatus: "CONFIRMED" as const, classReasons: [], classBy: decidedBy, classAt: now };
  }
  return {
    category: r.category ?? "BERLINE", classCode: r.code, classStatus: r.status, classReasons: r.reasons,
    classBy: r.status === "AUTO" ? "auto" : null, classAt: r.status === "AUTO" ? now : null,
  };
}
