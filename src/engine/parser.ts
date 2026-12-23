import { correctToken, HINGLISH, STOPWORDS } from "./lexicon.js";
import type { CatalogFrame, Finish, MaterialFamily, ParsedIntent, SizeBand, WeightBuild } from "./types.js";

const COLOUR_WORDS: { colour: string; re: RegExp }[] = [
  { colour: "rose gold", re: /\brose[- ]gold\b|\brosegold\b/ },
  { colour: "transparent", re: /\btransparent\b|\bcrystal\b|\bclear\b|\bfrost(?:ed)?\b|\bsmoky\b|\bsee[- ]through\b/ },
  { colour: "tortoise", re: /\btortoise(?:shell)?\b|\bhavana\b|\bturtle\b|\bhoney(?:comb| brown)?\b|\bdemi\b/ },
  { colour: "maroon", re: /\bmaroon\b|\bburgundy\b|\bwine\b/ },
  { colour: "gunmetal", re: /\bgunmetal\b/ },
  { colour: "black", re: /\bblack\b/ },
  { colour: "grey", re: /\bgrey\b|\bgray\b/ },
  { colour: "blue", re: /\bblue\b|\bnavy\b/ },
  { colour: "brown", re: /\bbrown\b/ },
  { colour: "green", re: /\bgreen\b|\bolive\b/ },
  { colour: "pink", re: /\bpink\b|\bflamingo\b|\bblush\b/ },
  { colour: "gold", re: /\bgold\b/ },
  { colour: "silver", re: /\bsilver\b/ },
  { colour: "red", re: /\bred\b/ },
  { colour: "purple", re: /\bpurple\b|\bviolet\b|\blavender\b/ },
  { colour: "orange", re: /\borange\b/ },
  { colour: "yellow", re: /\byellow\b/ },
  { colour: "amber", re: /\bamber\b/ },
  { colour: "beige", re: /\bbeige\b/ },
  { colour: "white", re: /\bwhite\b/ },
];

export function normalizeQuery(raw: string): { text: string; language: ParsedIntent["language"]; hinglishHits: number } {
  let text = raw.toLowerCase();
  text = text.replace(/₹/g, " rs ");
  text = text.replace(/[^a-z0-9+\-./\s]/g, " ");
  text = text.replace(/\bclip\s+on\b/g, "clip-on");
  text = text.replace(/\bcat\s+eyes?\b/g, "cat-eye");
  text = text.replace(/\bcateyes\b/g, "cat-eye");
  text = text.replace(/\bhalf\s+rim\b/g, "half-rim");
  text = text.replace(/\bhalf\s+frames?\b/g, "half-rim");
  text = text.replace(/\bsemi[- ]frameless\b/g, "half-rim");
  text = text.replace(/\bfull\s+rim\b/g, "full-rim");
  text = text.replace(/\brim\s*less\b/g, "rimless");
  text = text.replace(/\brim\s+les\b/g, "rimless");
  text = text.replace(/\brim\s+lees\b/g, "rimless");
  text = text.replace(/\brose\s+gold\b/g, "rose-gold");
  text = text.replace(/\bextra\s+wide\b/g, "extra-wide");
  text = text.replace(/\bextra\s+narrow\b/g, "extra-narrow");
  text = text.replace(/\bsmall\s+face\b/g, "small-face");
  text = text.replace(/\bwide\s+face\b/g, "wide-face");
  text = text.replace(/\bblue\s+lens(?:es)?\b/g, "eyeglasses");
  text = text.replace(/\bbluelens(?:es)?\b/g, "eyeglasses");
  text = text.replace(
    /\b(dark|light|matte|matt|shiny)(black|blue|grey|gray|brown|green|pink|gold|silver|red|purple|white|navy|orange|yellow|maroon)\b/g,
    "$1 $2",
  );

  const tokens = text.split(/\s+/).filter(Boolean);
  let hinglishHits = 0;
  const mapped = tokens.map((tok) => {
    if (HINGLISH[tok] !== undefined) {
      hinglishHits += 1;
      return HINGLISH[tok];
    }
    return correctToken(tok);
  });
  let joined = mapped.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  joined = joined.replace(/\bclip\s+on\b/g, "clip-on");
  joined = joined.replace(/\bcat\s+eyes?\b/g, "cat-eye");
  joined = joined.replace(/\brose\s+gold\b/g, "rose-gold");
  joined = joined.replace(/\bfull\s+rim\b/g, "full-rim");
  joined = joined.replace(/\bhalf\s+rim\b/g, "half-rim");
  joined = joined.replace(/\bhalf\s+frames?\b/g, "half-rim");
  joined = joined.replace(/\bsemi[- ]frameless\b/g, "half-rim");
  const language: ParsedIntent["language"] = hinglishHits >= 2 ? "hinglish" : hinglishHits === 1 ? "mixed" : "en";
  return { text: joined, language, hinglishHits };
}

function has(text: string, re: RegExp): boolean {
  return re.test(text);
}

const LENS_PROTECTION_RE =
  /\bblue[\s-]?light\b|\bblue[\s-]?cut\b|\bbluelight\b|\bbluecut\b|\bblue[\s-]?ray\b|\bblue[\s-]?blocker\b|\bblue[\s-]?lens(?:es)?\b|\bbluelens(?:es)?\b|\bcomputer\b|\bscreen protection\b/;

function stripLensProtectionPhrases(text: string): string {
  return text
    .replace(/\bblue[\s-]?light\b/g, " ")
    .replace(/\bblue[\s-]?cut\b/g, " ")
    .replace(/\bbluelight\b/g, " ")
    .replace(/\bbluecut\b/g, " ")
    .replace(/\bblue[\s-]?ray\b/g, " ")
    .replace(/\bblue[\s-]?blocker\b/g, " ")
    .replace(/\bblue[\s-]?lens(?:es)?\b/g, " ")
    .replace(/\bbluelens(?:es)?\b/g, " ")
    .replace(/\bscreen protection\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseIntentRules(raw: string, reference?: CatalogFrame | null): ParsedIntent {
  const { text, language } = normalizeQuery(raw);
  const notes: string[] = [];
  const colours: string[] = [];
  let colourJoin: "and" | "or" = "and";
  const lensProtection = LENS_PROTECTION_RE.test(text) || LENS_PROTECTION_RE.test(raw.toLowerCase());
  const colourText = lensProtection ? stripLensProtectionPhrases(text) : text;

  const honeyBrown = /\bhoney brown\b|\bhoney\b/.test(colourText) && !/\bhoneycomb\b/.test(colourText);
  if (honeyBrown) {
    colours.push("tortoise");
    notes.push("Mapped honey / honey brown to tortoise.");
  }

  for (const { colour, re } of COLOUR_WORDS) {
    if (colour === "tortoise" && honeyBrown) continue;
    if (colour === "brown" && honeyBrown) continue;
    if (colour === "gold" && colours.includes("rose gold")) {
      const stripped = colourText.replace(/rose-gold/g, " ");
      if (!/\bgold\b/.test(stripped)) continue;
    }
    if (re.test(colourText) && !colours.includes(colour)) colours.push(colour);
  }

  // "light blue" is a colour, not a weight request.
  const lightAsColour = /\blight (blue|pink|grey|gray|green|purple|brown)\b/.test(colourText);
  if (/\bmaroongbrown\b|\bmaroonbrown\b/.test(text)) {
    colours.push("maroon", "brown");
  }

  let category: ParsedIntent["category"];
  if (/\bsunglasses\b|\bsunnies\b|\bshades\b|\bgoggles\b/.test(text)) category = "sunglasses";
  else if (/\beyeglasses\b|\bspectacles\b|\bframes\b|\bspecs\b|\bspex\b|\bspec\b|\bglasses\b/.test(text) && !/\bsunglasses\b|\bshades\b/.test(text)) {
    category = "eyeglasses";
  }
  if (lensProtection) {
    if (!category) category = "eyeglasses";
    notes.push("Treated blue-light / blue-lens / computer / screen-protection wording as a lens request, not a blue frame colour.");
  }

  let gender: ParsedIntent["gender"];
  if (/\b(men|man|male|gents|him|boy)\b/.test(text)) gender = "men";
  if (/\b(women|woman|female|ladies|her|girl)\b/.test(text)) gender = "women";

  const shapes: string[] = [];
  if (/\bwayfarer\b|\btrapez/.test(text)) shapes.push("Square");
  if (/\brectangular\b/.test(text) && !/\brectangle\b/.test(text)) shapes.push("Geometric");
  else if (/\brectangle\b/.test(text)) shapes.push("Rectangle");
  if (/\bsquare\b/.test(text) && !shapes.includes("Square")) shapes.push("Square");
  if (/\bsquare face\b/.test(text) && !shapes.includes("Square")) shapes.push("Square");
  if (/\bcircle face\b|\bcircles face\b|\bgol face\b/.test(text) && !shapes.includes("Round")) shapes.push("Round");
  if (/\bcat-eye\b|\bcateye\b|\bcateyes\b|\bcat eyes\b|\bbutterfly\b|\bupswept\b/.test(text)) shapes.push("Cat Eye");
  if (/\baviator\b|\bnavigator\b|\bteardrop\b|\bpilots?\b/.test(text)) shapes.push("Aviator");
  if (/\bclubmaster\b|\bbrowline\b|\bthick top\b|\btop bar\b/.test(text)) shapes.push("Clubmaster");
  if (/\bgeometric\b|\bhexagon|\bheagonal\b|\bsix[- ]sided\b|\bangular\b|\bedgy\b/.test(text)) shapes.push("Geometric");
  if (/\boval\b/.test(text) && !/\boval face\b/.test(text)) shapes.push("Oval");
  if (/\bround\b/.test(text) && !/\bround(?:er)?(?:\s+\w+){0,2}\s+face\b/.test(text)) shapes.push("Round");
  if (/\bsports?\b/.test(text) && /\b(sunglass|goggle|shade)/.test(text)) {
    // sport collection handled separately
  }

  let shapeJoin: "and" | "or" = "and";
  if (shapes.includes("Square") && shapes.includes("Round") && /\bbetween\b|\bor\b/.test(text)) {
    shapeJoin = "or";
    notes.push("Treated between square and round as either shape.");
  }
  if (shapes.includes("Aviator") && shapes.includes("Square")) {
    shapes.splice(shapes.indexOf("Square"), 1);
    notes.push("Kept aviator when the query also said square.");
  }
  if (shapes.includes("Cat Eye") && shapes.includes("Oval")) {
    shapes.splice(shapes.indexOf("Oval"), 1);
  }
  if (/\bround or oval\b|\brounder\b/.test(text)) {
    if (!shapes.includes("Round")) shapes.push("Round");
    if (!shapes.includes("Oval")) shapes.push("Oval");
    shapeJoin = "or";
  }

  let rim: ParsedIntent["rim"];
  if (/\brimless\b|\bframeless\b|\bscrewless\b|\brim less\b|\brim les\b|\brim lees\b/.test(text)) rim = "Rimless";
  else if (/\bhalf-rim\b|\bhalf rim\b|\bhalf[- ]frames?\b|\bsemi[- ]frameless\b|\bsupra\b/.test(text)) rim = "Half Rim";
  else if (/\bfull-rim\b|\bfull rim\b|\brimmed\b/.test(text)) rim = "Full Rim";

  const materials: MaterialFamily[] = [];
  if (/\btitanium\b/.test(text)) materials.push("titanium");
  else if (/\bacetate\b/.test(text)) materials.push("acetate");
  else if (/\btr90\b|\btrn\b/.test(text)) materials.push("tr90");
  else if (/\bmetal\b|\bsteel\b/.test(text)) materials.push("metal");

  const finishes: Finish[] = [];
  const wantsMatte = /\bmatte\b|\bmatt\b|\bnon[- ]reflective\b|\bdo not shine\b|\bdoes not shine\b|\bnot shine\b|\bno shine\b|\bwithout the shine\b|\bwithout the shiny\b|\bwithout shine\b/.test(text);
  const wantsShiny = /\bshiny\b|\bglossy\b|\bgloss\b|\bhigh[- ]shine\b|\bshine\b/.test(text) && !wantsMatte;
  if (wantsMatte) finishes.push("matte");
  if (wantsShiny) finishes.push("shiny");
  if (/\bgradient\b|\bfade from dark\b|\bdark to light\b/.test(text)) finishes.push("gradient");
  if (/\bclip-on\b|\bclipon\b|\bclip\b/.test(text)) finishes.push("clip-on");
  if (/\bpolar/.test(text)) finishes.push("polarized");
  if (/\btwo[- ]tone\b|\bdual tone\b|\bdifferent colour on top\b|\btop and bottom\b|\bdarker top\b/.test(text)) finishes.push("two-tone");

  let size: SizeBand | undefined;
  if (/\bextra-wide\b|\bxxl\b|\bextra wide\b/.test(text)) size = "extra wide";
  else if (/\bextra-narrow\b|\bextra narrow\b/.test(text)) size = "extra narrow";
  else if (/\bwide\b|\bbig\b|\blarge\b|\bwide-face\b|\bchubby\b|\boversized\b|\boversize\b/.test(text)) size = "wide";
  else if (/\bnarrow\b|\bsmall-face\b|\bsmall\b|\bpetite\b/.test(text)) size = "narrow";
  else if (/\bmedium\b/.test(text)) size = "medium";

  let weight: WeightBuild | undefined;
  if (/\bfeather\b|\bweightless\b|\bultra light\b|\bbarely[- ]there\b/.test(text)) weight = "feather light";
  else if (/\bthin\b|\bslim\b|\bwire\b|\bslimmer\b/.test(text) && !/\bthin bottom\b/.test(text)) weight = "thin";
  else if (/\bchunky\b|\bthick\b|\bbold\b/.test(text) && !/\bthick top\b/.test(text)) weight = "chunky";
  else if (!/\bdark to light\b|\bfrom dark\b/.test(text) && (lightAsColour || /\blight(?:weight)?\b|\bairy\b/.test(stripLensProtectionPhrases(text)))) weight = "light";

  let maxPriceInr: number | undefined;
  const under = text.match(/\b(?:under|below|upto|up to|less than)\s*(?:rs|inr)?\s*(\d{3,5})\b/);
  const rs = text.match(/\b(?:rs|inr)\s*(\d{3,5})\b/);
  if (under) maxPriceInr = Number(under[1]);
  else if (rs) maxPriceInr = Number(rs[1]);
  else if (/\bcheap\b|\bbudget\b|\baffordable\b|\bsasta\b/.test(text)) {
    maxPriceInr = 1000;
    notes.push("Interpreted cheap / sasta as up to ₹1000.");
  }

  let brand: string | undefined;
  if (/\blenskart air\b|\bair\b/.test(text) && /\b(air|lenskart air)\b/.test(text)) {
    if (/\blenskart air\b/.test(text) || (/\bair\b/.test(text) && !/\baviator\b/.test(text))) brand = "lenskart air";
  }
  if (/\bvincent chase\b|\bvc\b/.test(text)) brand = "vincent chase";
  if (/\bjohn jacobs\b|\bjj\b/.test(text)) brand = "john jacobs";
  if (/\bhustlr\b/.test(text)) brand = "lenskart hustlr";
  if (/\bstudio\b/.test(text) && /\blenskart\b/.test(text)) brand = "lenskart studio";
  if (/\bowndays\b/.test(text)) brand = "owndays";
  if (/\bmeller\b/.test(text)) brand = "meller";
  if (/\bpetit lunetier\b|\blunetier\b/.test(text)) brand = "le petit lunetier";
  if (/\bfossil\b/.test(text)) brand = "fossil";

  // Bare "air" is a Lenskart Air cue in this catalogue vocabulary.
  if (!brand && /\bair\b/.test(text)) brand = "lenskart air";

  const collectionSport = /\bsport|\bathleisure\b|\bgoggles\b|\briding\b/.test(text);

  const visualTraits: string[] = [];
  if (/\bpastel\b|\bdusty\b|\bmuted\b|\bsoft\b/.test(text)) visualTraits.push("pastel");
  if (/\bfrost/.test(text)) visualTraits.push("frosted");
  if (/\bsmoky\b|\bsmoke\b/.test(text)) visualTraits.push("smoky");
  if (/\bminimal\b|\bbarely notice\b|\balmost disappear\b|\bsubtle\b/.test(text)) visualTraits.push("minimal");
  if (/\btransparent\b|\bcrystal\b|\bclear\b/.test(text)) visualTraits.push("transparent");
  if (/\bexpensive\b|\bold money\b|\bpremium\b/.test(text)) visualTraits.push("premium");
  if (/\boffice\b/.test(text)) visualTraits.push("office");
  if (/\bvintage\b|\bretro\b|\bold[- ]school\b/.test(text)) visualTraits.push("vintage");
  if (/\bmarble\b/.test(text)) visualTraits.push("marble");
  if (/\bfancy\b/.test(text)) visualTraits.push("premium");
  if (/\bkeyhole\b|\bkeyhoe\b/.test(text)) visualTraits.push("keyhole");

  let faceShape: string | undefined;
  const hinglishRoundFrames = /\bgol\b/.test(raw.toLowerCase()) && /\bchehr/.test(raw.toLowerCase());
  if (hinglishRoundFrames && !shapes.includes("Round")) shapes.push("Round");
  if (!hinglishRoundFrames && /\bround(?:\s+\w+){0,2}\s+face\b/.test(text)) faceShape = "Round";
  else if (/\bheart(?: shaped)? face\b|\bheart shaped\b/.test(text)) faceShape = "Heart";
  else if (/\boval face\b/.test(text)) faceShape = "Oval";
  else if (/\boblong face\b|\blong(?:\s+\w+){0,2}\s+face\b/.test(text)) faceShape = "Oblong";
  else if (/\bdiamond(?: shaped)? face\b|\bdiamond shaped\b/.test(text)) faceShape = "Diamond";

  const asksFaceSuit = Boolean(faceShape) ||
    /\bface shape\b|\bface shap\b|\bchubby face\b|\bwhich frames suit\b|\bwhat frames suit\b|\bsuit me\b|\bfor my face\b|\bfit my face\b|\bmy face\b|\bthat suit\b|\bface match\b|\bface trial\b|\bface check\b|\bface recognition\b|\bface suitable\b|\bface test\b/.test(text);

  const referenceChanges: string[] = [];
  let referenceMode: ParsedIntent["referenceMode"];
  if (reference || /\blike this\b|\bthis\b|\bsimilar\b|\bsame\b/.test(text)) {
    if (reference) referenceMode = /\blike this\b|\bthis\b|\bsimilar\b|\bsame\b|\bbut\b/.test(text) ? "modify" : "similar";
    if (/\bmatte\b/.test(text)) referenceChanges.push("matte");
    if (/\bcrystal\b|\bclear\b|\btransparent\b/.test(text)) referenceChanges.push("transparent");
    if (/\brounder\b|\bround face\b/.test(text)) referenceChanges.push("rounder");
    if (/\brectangular\b|\brectangle\b/.test(text)) referenceChanges.push("rectangle");
    if (/\blighter\b/.test(text)) referenceChanges.push("lighter");
    if (/\bsmaller face\b|\bnarrower\b/.test(text)) referenceChanges.push("narrower");
    if (/\banother colour\b|\banother color\b|\bother colour\b/.test(text)) referenceChanges.push("other-colour");
    if (/\bnose pads?\b/.test(text)) referenceChanges.push("nose-pads");
    if (/\btortoise\b/.test(text)) referenceChanges.push("tortoise");
    if (/\bpastel\b|\bmuted\b|\bsofter\b/.test(text)) referenceChanges.push("lighter-colour");
    if (/\bthin\b|\bthinner\b/.test(text)) referenceChanges.push("thin");
    if (/\bwithout the shine\b|\bwithout the shiny\b|\bmatte\b/.test(text)) referenceChanges.push("matte");
  }

  const structured =
    Boolean(category || gender || colours.length || shapes.length || rim || materials.length || finishes.length || size || weight || maxPriceInr || brand || collectionSport || referenceMode);
  const styleOnly = !structured && visualTraits.length > 0;

  if (!structured && !styleOnly) notes.push("No hard catalogue constraint parsed; ranking by lexical and visual overlap.");

  // Drop colour gold if rose gold already captured and query only said rose gold.
  if (colours.includes("rose gold") && colours.includes("gold") && !/\bgold\b/.test(colourText.replace(/rose-gold/g, ""))) {
    colours.splice(colours.indexOf("gold"), 1);
  }

  return {
    raw,
    sanitized: text,
    language,
    category,
    gender,
    colours,
    colourJoin,
    shapes: unique(shapes),
    shapeJoin,
    rim,
    materials,
    finishes,
    size,
    weight,
    maxPriceInr,
    brand,
    collectionSport: collectionSport || undefined,
    visualTraits: unique(visualTraits),
    asksFaceSuit,
    faceShape,
    referenceMode,
    referenceChanges,
    styleOnly,
    notes,
    parser: "rules",
  };
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}

export function intentTokens(intent: ParsedIntent): string[] {
  return intent.sanitized
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

export function hasEyewearConstraints(intent: ParsedIntent): boolean {
  return Boolean(
    intent.category ||
      intent.gender ||
      intent.colours.length ||
      intent.shapes.length ||
      intent.rim ||
      intent.materials.length ||
      intent.finishes.length ||
      intent.size ||
      intent.weight ||
      intent.maxPriceInr != null ||
      intent.brand ||
      intent.collectionSport ||
      intent.visualTraits.length ||
      intent.asksFaceSuit ||
      intent.faceShape ||
      intent.referenceMode ||
      intent.referenceChanges.length ||
      intent.styleOnly ||
      /\bunisex\b/.test(intent.sanitized),
  );
}

export function mergeLlmIntent(base: ParsedIntent, llm: Partial<ParsedIntent>): ParsedIntent {
  const merged: ParsedIntent = { ...base, parser: "rules+llm", notes: [...base.notes, "Merged optional LLM parse; rule constraints kept."] };
  if (!merged.category && llm.category) merged.category = llm.category;
  if (!merged.gender && llm.gender) merged.gender = llm.gender;
  if (!merged.colours.length && llm.colours?.length) merged.colours = llm.colours;
  if (!merged.shapes.length && llm.shapes?.length) merged.shapes = llm.shapes;
  if (!merged.rim && llm.rim) merged.rim = llm.rim;
  if (!merged.materials.length && llm.materials?.length) merged.materials = llm.materials;
  if (!merged.finishes.length && llm.finishes?.length) merged.finishes = llm.finishes;
  if (!merged.size && llm.size) merged.size = llm.size;
  if (!merged.weight && llm.weight) merged.weight = llm.weight;
  if (merged.maxPriceInr == null && llm.maxPriceInr != null) merged.maxPriceInr = llm.maxPriceInr;
  if (!merged.brand && llm.brand) merged.brand = llm.brand;
  if (llm.visualTraits?.length) merged.visualTraits = unique([...merged.visualTraits, ...llm.visualTraits]);
  if (llm.asksFaceSuit) merged.asksFaceSuit = true;
  if (!merged.faceShape && llm.faceShape) merged.faceShape = llm.faceShape;
  if (!hasEyewearConstraints(base) && typeof llm.offDomain === "boolean") merged.offDomain = llm.offDomain;
  return merged;
}
