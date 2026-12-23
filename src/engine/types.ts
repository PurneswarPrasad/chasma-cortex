export type Category = "eyeglasses" | "sunglasses";
export type GenderPref = "men" | "women";
export type FaceShape = "Round" | "Square" | "Oblong" | "Heart" | "Oval" | "Diamond";
export type FrameShape =
  | "Square"
  | "Rectangle"
  | "Round"
  | "Cat Eye"
  | "Geometric"
  | "Aviator"
  | "Clubmaster"
  | "Oval"
  | "Sports";
export type RimType = "Full Rim" | "Rimless" | "Half Rim";
export type SizeBand = "extra narrow" | "narrow" | "medium" | "wide" | "extra wide";
export type WeightBuild = "thin" | "light" | "feather light" | "chunky";
export type Finish = "matte" | "shiny" | "gradient" | "clip-on" | "polarized" | "two-tone";
export type MaterialFamily = "metal" | "acetate" | "titanium" | "tr90";

export interface CatalogFrame {
  product_id: number;
  product_name: string;
  brand: string;
  title: string;
  collection: string;
  sub_collection: string;
  model_no: string;
  category: Category;
  gender: "Men" | "Women" | "Unisex";
  frame_shape: FrameShape | string;
  rim_type: RimType | string;
  frame_colour: string;
  temple_colour: string;
  frame_material: string;
  temple_material: string;
  size_label: string;
  frame_size: string;
  size_code: string;
  lens_width_mm: number | null;
  lens_height_mm: number | null;
  bridge_mm: number | null;
  temple_length_mm: number | null;
  frame_width_mm: number | null;
  weight_g: number | null;
  weight_group: string;
  price_inr: number;
  market_price_inr: number;
  prescription_types: string;
  avg_rating: number | null;
  rating_count: number | null;
  front_image_url: string;
  side_image_url: string;
  product_page_url: string;
}

export interface VisualMetadata {
  product_id: number;
  transparency: "opaque" | "translucent" | "transparent" | "crystal";
  pastel: boolean;
  tone: "warm" | "cool" | "neutral" | "mixed";
  finish: "matte" | "shiny" | "mixed" | "unknown";
  bridgeFeel: "nose-pads" | "saddle" | "keyhole" | "unknown";
  hybridShape: boolean;
  minimal: boolean;
  colourFamilies: string[];
  traits: string[];
  source: "text" | "vision" | "text+vision";
}

export interface ShopperProfile {
  faceShape?: FaceShape | string;
  faceWidthMm?: number;
  fitMinMm?: number;
  fitMaxMm?: number;
  gender?: "male" | "female" | "men" | "women";
  budgetInr?: number;
  applyFaceShapeRule?: boolean;
}

export interface ReferenceContext {
  productId: number;
}

export interface ParsedIntent {
  raw: string;
  sanitized: string;
  language: "en" | "hinglish" | "mixed";
  category?: Category;
  gender?: GenderPref;
  colours: string[];
  colourJoin: "and" | "or";
  shapes: string[];
  shapeJoin: "and" | "or";
  rim?: RimType;
  materials: MaterialFamily[];
  finishes: Finish[];
  size?: SizeBand;
  weight?: WeightBuild;
  maxPriceInr?: number;
  brand?: string;
  collectionSport?: boolean;
  visualTraits: string[];
  asksFaceSuit: boolean;
  faceShape?: string;
  referenceMode?: "similar" | "modify";
  referenceChanges: string[];
  styleOnly: boolean;
  notes: string[];
  parser: "rules" | "rules+llm";
  offDomain?: boolean;
}

export interface GuardDecision {
  rule: string;
  action: "allow" | "block" | "sanitize" | "filter" | "relax";
  detail: string;
  removed?: number;
}

export interface TraceStep {
  name: string;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  costInr: number;
  provider: string;
  detail: string;
}

export interface MatchExplanation {
  reasons: string[];
  matchedConstraints: string[];
  visualHits: string[];
  relaxed: string[];
}

export interface SearchHit {
  frame: CatalogFrame;
  visual: VisualMetadata;
  score: number;
  explanation: MatchExplanation;
  exact: boolean;
}

export interface SearchRequest {
  query: string;
  shopper?: ShopperProfile;
  referenceProductId?: number;
  limit?: number;
  useLlm?: boolean;
}

export interface SearchResponse {
  query: string;
  blocked: boolean;
  blockReason?: string;
  intent: ParsedIntent | null;
  deadEnd: boolean;
  deadEndLabel?: string;
  relaxedConstraints: string[];
  results: SearchHit[];
  candidateCount: number;
  exactCount: number;
  guards: GuardDecision[];
  trace: TraceStep[];
  totals: {
    latencyMs: number;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    costInr: number;
  };
  catalogSource: "dataset" | "fixture";
}

export interface LoadedCatalog {
  frames: CatalogFrame[];
  byId: Map<number, CatalogFrame>;
  visual: Map<number, VisualMetadata>;
  source: "dataset" | "fixture";
  dataDir: string | null;
}
