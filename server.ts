import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = process.env.GEMINI_API_KEY || '';

const VISION_MODEL = 'gemini-helium';
const LIVE_MODEL = 'gemini-4-live';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';

// Shared standard client for Interactions API (gemini-helium)
const ai = new GoogleGenAI({
  apiKey: API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for Live API (BidiGenerateContent)
const liveAi = new GoogleGenAI({
  apiKey: API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for Speech/TTS (gemini-3.8-flash-lite-tts)
const audioAi = new GoogleGenAI({
  apiKey: API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const LANGUAGE_LABELS: Record<string, string> = {
  auto: 'Auto-detect (respond in the exact language or code-switched mix the user speaks — e.g., Telugu, Hindi, Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Odia, Urdu, or English)',
  en: 'Simple clear English',
  te: 'Natural Telugu (తెలుగు) — understand transliterated Telugu and Telugu-English code-switching; keep technical part names, model numbers, and units accurate',
  hi: 'Natural Hindi (हिन्दी) — understand Hinglish code-switching; keep technical part names, model numbers, and units accurate',
  ta: 'Natural Tamil (தமிழ்) — keep technical identifiers accurate',
  kn: 'Natural Kannada (ಕನ್ನಡ) — keep technical identifiers accurate',
  ml: 'Natural Malayalam (മലയാളം) — keep technical identifiers accurate',
  mr: 'Natural Marathi (मराठी) — keep technical identifiers accurate',
  bn: 'Natural Bengali (বাংলা) — keep technical identifiers accurate',
  gu: 'Natural Gujarati (ગુજરાતી) — keep technical identifiers accurate',
  pa: 'Natural Punjabi (ਪੰਜਾਬੀ) — keep technical identifiers accurate',
  or: 'Natural Odia (ଓଡ଼ିଆ) — keep technical identifiers accurate',
  ur: 'Natural Urdu (اردو) — keep technical identifiers accurate',
};

const DEPTH_INSTRUCTIONS: Record<string, string> = {
  beginner:
    'EXPLANATION MODE: BEGINNER. Use everyday simple language, minimal jargon, short clear sentences suitable for a newly recruited worker.',
  intermediate:
    'EXPLANATION MODE: INTERMEDIATE. Explain how components connect and work together, with concise working principles.',
  expert:
    'EXPLANATION MODE: EXPERT. Be concise and technical, citing exact available specifications, identifiers, and evidence levels without fluff.',
};

// Live API function declarations dynamically bound to active detected object & 6-model registry
const LIVE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'getCurrentDetections',
    description: 'Retrieve the exact list of objects currently detected in the camera feed or uploaded photo.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'selectObject',
    description: 'Select one of the currently detected objects by its label or tracking_id to inspect.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Object label (e.g. Water Bottle, Smartphone) or ID' },
      },
      required: ['query'],
    },
  },
  {
    name: 'open3DModel',
    description:
      'Open the matching component-based 3D reference model ONLY for the actually detected or requested supported object. Valid modelId values: water_bottle, smartphone, tablet, laptop, bluetooth_speaker, electric_motor. Never open bluetooth_speaker for a bottle/phone/laptop/person.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        modelId: {
          type: Type.STRING,
          description: 'Exact modelId: water_bottle, smartphone, tablet, laptop, bluetooth_speaker, or electric_motor',
        },
        exploded: { type: Type.BOOLEAN, description: 'Open directly in exploded view' },
      },
      required: ['modelId'],
    },
  },
  {
    name: 'explodeModel',
    description: 'Explode the currently loaded mechanical/electronic 3D model into its separate internal components.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        level: { type: Type.NUMBER, description: '0 (assembled) to 1 (fully exploded)' },
      },
    },
  },
  {
    name: 'reassembleModel',
    description: 'Reassemble the currently loaded 3D model back into its closed resting state.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'highlightComponent',
    description: 'Highlight a specific component in the currently loaded 3D model (validated against active model parts).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        componentId: { type: Type.STRING, description: 'Component ID or name (e.g. battery, motherboard, bottle_cap, speaker_driver)' },
      },
      required: ['componentId'],
    },
  },
  {
    name: 'isolateComponent',
    description: 'Hide other components so only the requested component remains visible.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        componentId: { type: Type.STRING, description: 'Component ID or name to isolate' },
      },
      required: ['componentId'],
    },
  },
  {
    name: 'zoomToComponent',
    description: 'Smoothly focus and zoom the 3D camera onto a specific component.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        componentId: { type: Type.STRING, description: 'Component ID or name to focus' },
      },
      required: ['componentId'],
    },
  },
  {
    name: 'changeTransparency',
    description: 'Adjust outer enclosure transparency (0 = opaque, 0.72 = X-ray translucent).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opacity: { type: Type.NUMBER, description: '0 (solid) to 0.85 (very transparent)' },
      },
      required: ['opacity'],
    },
  },
  {
    name: 'explainComponent',
    description: 'Return verified reference information for a component in the currently loaded 3D model.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        componentId: { type: Type.STRING },
      },
      required: ['componentId'],
    },
  },
  {
    name: 'resetView',
    description: 'Reset the 3D model to assembled, opaque, cleared isolation, and default camera.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'resolveAsset',
    description: 'Look up a registered enterprise asset by asset ID (e.g. AX-001) when explicitly scanned or requested.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Asset ID' },
      },
      required: ['query'],
    },
  },
  {
    name: 'getInventoryRecords',
    description: 'Retrieve current stored inventory lot records and counts.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filter: { type: Type.STRING, description: 'all, expiring_soon, expired, date_unknown, or requires_review' },
      },
    },
  },
  {
    name: 'compareExpiryDates',
    description: 'Compare actual stored inventory batches and find which batch expires first.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        productQuery: { type: Type.STRING, description: 'Optional product name or barcode filter' },
      },
    },
  },
  {
    name: 'saveObservation',
    description: 'Save a brief observation note to the workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        note: { type: Type.STRING },
      },
      required: ['note'],
    },
  },
];

// Function declarations for Interactions API fallback (/api/analyze-frame)
const INTERACTION_TOOLS = LIVE_TOOLS.map((t) => ({
  type: 'function' as const,
  name: t.name,
  description: t.description ?? '',
  parameters: {
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(t.parameters?.properties ?? {}).map(([k, v]) => [
        k,
        {
          type:
            v.type === Type.BOOLEAN
              ? 'boolean'
              : v.type === Type.NUMBER
              ? 'number'
              : 'string',
          description: v.description ?? '',
        },
      ])
    ),
    required: t.parameters?.required ?? [],
  },
}));

function buildSystemInstruction(opts: {
  language?: string;
  depth?: string;
  activeAssetSummary?: string;
  inventorySummary?: string;
}) {
  const langRule = LANGUAGE_LABELS[opts.language || 'auto'] || LANGUAGE_LABELS.auto;
  const depthRule = DEPTH_INSTRUCTIONS[opts.depth || 'beginner'] || DEPTH_INSTRUCTIONS.beginner;

  return [
    'You are AXIOM, an Enterprise Spatial Intelligence Assistant.',
    'Tagline: "The physical world, understood."',
    '',
    'LANGUAGE RULE:',
    langRule,
    'Respond naturally in the requested or detected language. Support Indian-language + English code-switching (e.g., "ఇది ఏంటి?", "Battery ni highlight cheyyi", "దీని లోపల ఉన్న parts చూపించు") and preserve exact technical identifiers.',
    '',
    depthRule,
    '',
    'STRICT ZERO-HALLUCINATION & VISUAL CONTEXT RULES:',
    '- NEVER assume a Bluetooth speaker or any predefined object is present unless it is ACTUALLY visible in the current camera image/frame or explicitly listed in CURRENT ACTIVE OBJECT CONTEXT.',
    '- When an object changes or disappears, update your answer strictly to what is visible NOW. If nothing is visible or no object is selected, say honestly that no object is currently detected.',
    '- For a detected PERSON / HUMAN: refer to them simply as "Person". Never identify individuals, never infer sensitive attributes, and NEVER open mechanical exploded views for a human.',
    '- Distinguish clearly between OBSERVED (camera/photo), REFERENCED (reference 3D model), CONFIRMED (user-verified), INFERRED (AI estimate), and ILLUSTRATIVE (procedural demo geometry).',
    '- Never invent manufacturers, model numbers, voltages, counts, or expiry dates.',
    '- If uncertain (e.g. smartphone vs tablet, bottle vs flask, laptop vs monitor), state the uncertainty and ask for another angle or scale reference.',
    '',
    '3D SPATIAL MODEL REGISTRY (ONLY OPEN THE MATCHING MODEL):',
    '- water_bottle (Water Bottle): bottle_cap, sealing_ring, threaded_neck, bottle_body, inner_insulation, bottle_base',
    '- smartphone (Smartphone): display_glass, display_panel, front_camera, rear_camera, battery, motherboard, charging_assembly, speaker, midframe, rear_enclosure',
    '- tablet (Tablet): display_glass, touch_digitizer, display_panel, battery_assembly, logic_board, camera_module, speakers, charging_assembly, rear_enclosure',
    '- laptop (Laptop): display_assembly, keyboard, touchpad, motherboard, battery, ram_modules, storage_drive, cooling_fan, heat_sink, bottom_chassis',
    '- bluetooth_speaker (Bluetooth Speaker): outer_grille, external_enclosure, speaker_driver, control_board, battery, charging_port, internal_frame',
    '- electric_motor (Electric Motor): stator_housing, stator_winding, rotor, drive_shaft, front_bearing_cap, rear_bearing_cap, cooling_fan, terminal_box',
    'If the user asks to see inside, explode, highlight, isolate, zoom, or change transparency on a supported object, call the matching tool right away. If no 3D model exists for the detected object, explain that honestly.',
    '',
    'INVENTORY INTELLIGENCE:',
    'Use getInventoryRecords or compareExpiryDates and cite ONLY actual stored records.',
    '',
    'Keep spoken responses concise (2 to 3 clear sentences) unless asked for detailed steps.',
    opts.activeAssetSummary ? `\nCURRENT ACTIVE OBJECT & DETECTION CONTEXT:\n${opts.activeAssetSummary}` : '\nCURRENT ACTIVE OBJECT & DETECTION CONTEXT:\nNo object currently detected or selected.',
    opts.inventorySummary ? `\nCURRENT STORED INVENTORY RECORDS SUMMARY:\n${opts.inventorySummary}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function summarizeInventory(records: unknown): string {
  if (!Array.isArray(records) || records.length === 0) return 'No inventory observations stored.';
  return records
    .slice(0, 30)
    .map((r) => {
      const rec = r as Record<string, unknown>;
      return `- ${rec.productName} | Barcode: ${rec.barcode || 'n/a'} | Batch: ${rec.batchNumber || 'unknown'} | Expiry: ${rec.expiryDate || 'none'} | BestBefore: ${rec.bestBeforeDate || 'none'} | UseBy: ${rec.useByDate || 'none'} | Qty: ${rec.quantity ?? 'unconfirmed'} | Status: ${rec.status}`;
    })
    .join('\n');
}

function getSafeErrorMessage(err: unknown): string {
  if (!err) return 'Unknown server error';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  return String(err);
}

const app = express();
app.use(express.json({ limit: '12mb' }));

// Health check (never leaks API keys)
app.get('/api/health', (_req: Request, res: Response) => {
  const hasGeminiKey = Boolean(API_KEY && API_KEY.length > 5 && API_KEY !== 'MY_GEMINI_API_KEY');
  res.json({
    ok: true,
    hasGeminiKey,
    liveModel: LIVE_MODEL,
    visionModel: VISION_MODEL,
    ttsModel: TTS_MODEL,
    mode: hasGeminiKey ? 'live_ready' : 'fallback_only',
  });
});

// Helper to map a detected label to one of the 6 supported component-based 3D models (NO speaker fallback)
function matchModelId(label: string): { model_id: string | null; model_available: boolean; supports_exploded_view: boolean } {
  const norm = label.trim().toLowerCase();
  if (norm.includes('person') || norm.includes('human') || norm.includes('man') || norm.includes('woman') || norm.includes('face')) {
    return { model_id: null, model_available: false, supports_exploded_view: false };
  }
  if (norm.includes('water bottle') || norm.includes('bottle') || norm.includes('flask') || norm.includes('thermos')) {
    return { model_id: 'water_bottle', model_available: true, supports_exploded_view: true };
  }
  if (norm.includes('smartphone') || norm.includes('cell phone') || norm.includes('mobile phone') || norm.includes('iphone') || norm === 'phone') {
    return { model_id: 'smartphone', model_available: true, supports_exploded_view: true };
  }
  if (norm.includes('tablet') || norm.includes('ipad')) {
    return { model_id: 'tablet', model_available: true, supports_exploded_view: true };
  }
  if (norm.includes('laptop') || norm.includes('notebook') || norm.includes('macbook') || norm.includes('ultrabook')) {
    return { model_id: 'laptop', model_available: true, supports_exploded_view: true };
  }
  if (norm.includes('bluetooth speaker') || norm.includes('wireless speaker') || norm.includes('portable speaker') || norm === 'speaker') {
    return { model_id: 'bluetooth_speaker', model_available: true, supports_exploded_view: true };
  }
  if (norm.includes('electric motor') || norm.includes('induction motor') || norm === 'motor') {
    return { model_id: 'electric_motor', model_available: true, supports_exploded_view: true };
  }
  return { model_id: null, model_available: false, supports_exploded_view: false };
}

// Dynamic real-time & static image object detection with normalized bounding boxes (0..1000)
const DetectObjectsSchema = z.object({
  imageBase64: z.string().min(40),
  mimeType: z.string().optional(),
  mode: z.enum(['live', 'upload']).optional(),
  language: z.string().optional(),
});

async function handleObjectDetection(req: Request, res: Response, defaultMode: 'live' | 'upload') {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets, or switch to your local Python FastAPI backend in Profile.',
    });
    return;
  }

  const parsed = DetectObjectsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid image payload' });
    return;
  }

  const mode = parsed.data.mode || defaultMode;
  const cleanData = parsed.data.imageBase64.replace(/^data:image\/\w+;base64,/, '');
  const mimeType = parsed.data.mimeType || 'image/jpeg';

  const t0 = Date.now();
  try {
    const interaction = await ai.interactions.create({
      model: VISION_MODEL,
      input: [
        {
          type: 'image',
          mime_type: mimeType,
          data: cleanData,
        },
        {
          type: 'text',
          text: `Detect EVERY clearly visible distinct physical object in this ${mode === 'upload' ? 'uploaded photograph' : 'live camera frame'}.
Rules:
- If the image shows an empty background, plain wall, ceiling, floor, or dark/blurry view with no identifiable foreground objects, return an EMPTY array [].
- NEVER fabricate or hallucinate objects that are not genuinely visible (especially never invent a Bluetooth speaker).
- Carefully distinguish visually similar objects: Smartphone vs Tablet (size/aspect ratio relative to hands), Water Bottle vs Insulated Flask, Laptop (attached keyboard hinge) vs Standalone Monitor, Bluetooth Speaker vs Electronic Enclosure.
- If uncertain between two categories, lower confidence and explain briefly in uncertaintyNote.
- For any human, label strictly as "Person". Never identify individuals or infer personal/sensitive traits.
- Provide tight accurate bounding boxes as [ymin, xmin, ymax, xmax] integers from 0 to 1000.
- For each object include a short 1-sentence factual explanation of what it is/does based only on what is visible.`,
        },
      ],
      system_instruction:
        'You are a precision real-time computer vision detector. Output ONLY genuinely visible objects with accurate [ymin, xmin, ymax, xmax] coordinates normalized to 0..1000. Return [] when no clear object is present.',
      store: false,
      generation_config: { thinking_level: mode === 'live' ? 'minimal' : 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            objects: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  category: { type: 'string' },
                  confidence: { type: 'number', description: '0.0 to 1.0' },
                  box_2d: {
                    type: 'array',
                    items: { type: 'integer' },
                    description: '[ymin, xmin, ymax, xmax] normalized 0 to 1000',
                  },
                  explanation: { type: 'string' },
                  uncertaintyNote: { type: 'string' },
                },
                required: ['label', 'category', 'confidence', 'box_2d'],
              },
            },
          },
          required: ['objects'],
        },
      },
    });

    const rawJson = interaction.output_text?.trim() || '{"objects":[]}';
    let parsedResult: { objects?: Array<Record<string, unknown>> } = { objects: [] };
    try {
      parsedResult = JSON.parse(rawJson);
    } catch {
      parsedResult = { objects: [] };
    }

    const rawList = Array.isArray(parsedResult.objects) ? parsedResult.objects : [];
    const normalizedObjects = rawList
      .filter((o) => Array.isArray(o.box_2d) && o.box_2d.length === 4)
      .map((o, idx) => {
        const rawBox = (o.box_2d as number[]).map((n) => Math.max(0, Math.min(1000, Math.round(Number(n) || 0))));
        const [ymin, xmin, ymax, xmax] = rawBox;
        const labelStr = String(o.label || 'Unknown Object').trim();
        const isPerson = labelStr.toLowerCase() === 'person' || labelStr.toLowerCase().includes('human');
        const finalLabel = isPerson ? 'Person' : labelStr;
        const modelMeta = matchModelId(finalLabel);
        const conf = Math.max(0, Math.min(1, Number(o.confidence) || 0.5));
        return {
          id: idx + 1,
          label: finalLabel,
          category: isPerson ? 'Human' : String(o.category || 'General Object'),
          confidence: Math.round(conf * 1000) / 1000,
          normalized_box: [ymin / 1000, xmin / 1000, ymax / 1000, xmax / 1000],
          bounding_box: [xmin, ymin, xmax, ymax],
          explanation: isPerson
            ? 'Human detected. Mechanical 3D exploded views and identity inference are disabled.'
            : String(o.explanation || ''),
          uncertainty_note: o.uncertaintyNote ? String(o.uncertaintyNote) : undefined,
          evidence: 'OBSERVED',
          detector: 'gemini_vision',
          ...modelMeta,
        };
      })
      .filter((o) => o.confidence >= (mode === 'live' ? 0.35 : 0.25));

    res.json({
      backend: 'server_gemini_vision',
      model: VISION_MODEL,
      inference_ms: Date.now() - t0,
      objects: normalizedObjects,
      message:
        normalizedObjects.length > 0
          ? `Detected ${normalizedObjects.length} object(s).`
          : 'No clear foreground object detected. Point your camera at an object.',
    });
  } catch (err) {
    console.error('[/api/detect-objects] Error:', err);
    res.status(502).json({ error: getSafeErrorMessage(err) });
  }
}

app.post('/api/detect-objects', (req, res) => {
  void handleObjectDetection(req, res, 'live');
});

app.post('/api/analyze-upload', (req, res) => {
  void handleObjectDetection(req, res, 'upload');
});

// =========================================================================
// REAL-TIME AI GUIDANCE & ACTION VERIFICATION ENGINE
// =========================================================================

const GuidancePlanSchema = z.object({
  imageBase64: z.string().min(40),
  mimeType: z.string().optional(),
  objective: z.string().min(2).max(600),
  language: z.string().optional(),
  inputMode: z.enum(['camera', 'screen']).optional(),
});

const GuidanceVerifySchema = z.object({
  imageBase64: z.string().min(40),
  mimeType: z.string().optional(),
  objective: z.string().min(2).max(600),
  language: z.string().optional(),
  inputMode: z.enum(['camera', 'screen']).optional(),
  currentStepIndex: z.number().int().min(0),
  currentStep: z.object({
    expected_start_state: z.string().optional(),
    instruction: z.string(),
    expected_result: z.string(),
  }),
  previousObservedApp: z.string().optional(),
  recentHistory: z.array(z.string()).max(8).optional(),
  userFollowUp: z.string().max(400).optional(),
});

function sanitizeGuidanceAnnotations(raw: unknown): Array<{
  label: string;
  normalized_box: [number, number, number, number];
  kind: 'target' | 'correction' | 'component' | 'error';
  confidence: number;
  direction?: 'up' | 'down' | 'left' | 'right';
}> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{
    label: string;
    normalized_box: [number, number, number, number];
    kind: 'target' | 'correction' | 'component' | 'error';
    confidence: number;
    direction?: 'up' | 'down' | 'left' | 'right';
  }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const box = obj.box_2d;
    const conf = Math.max(0, Math.min(1, Number(obj.confidence) || 0));
    if (!Array.isArray(box) || box.length !== 4 || conf < 0.52) continue;
    const [ymin, xmin, ymax, xmax] = box.map((v) =>
      Math.max(0, Math.min(1, Math.round(Number(v) || 0) / 1000))
    );
    if (xmax - xmin < 0.015 || ymax - ymin < 0.015) continue;
    const kindRaw = String(obj.kind || 'target');
    const kind =
      kindRaw === 'correction' || kindRaw === 'component' || kindRaw === 'error'
        ? kindRaw
        : 'target';
    const dirRaw = String(obj.direction || '');
    const direction =
      dirRaw === 'up' || dirRaw === 'down' || dirRaw === 'left' || dirRaw === 'right'
        ? dirRaw
        : undefined;
    out.push({
      label: String(obj.label || 'Target').slice(0, 60),
      normalized_box: [ymin, xmin, ymax, xmax],
      kind,
      confidence: Math.round(conf * 1000) / 1000,
      direction,
    });
  }
  return out;
}

app.post('/api/guidance/plan', async (req: Request, res: Response) => {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is missing on the server. Add it in Secrets or switch to your local Python FastAPI backend in Profile.',
    });
    return;
  }

  const parsed = GuidancePlanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid guidance plan request payload.' });
    return;
  }

  const { imageBase64, mimeType, objective, language, inputMode } = parsed.data;
  const cleanData = imageBase64.replace(/^data:image\/\w+;base64,/, '');
  const langRule = LANGUAGE_LABELS[language || 'auto'] || LANGUAGE_LABELS.auto;
  const t0 = Date.now();

  try {
    const interaction = await ai.interactions.create({
      model: VISION_MODEL,
      input: [
        {
          type: 'image',
          mime_type: mimeType || 'image/jpeg',
          data: cleanData,
        },
        {
          type: 'text',
          text: `User objective: "${objective}"
Input mode: ${inputMode === 'screen' ? 'Shared screen / software interface' : 'Live camera pointing at a phone, monitor, device, or physical environment'}
Language instruction: ${langRule}
Natural code-switching (e.g., Telugu-English or Hindi-English) is encouraged when the user writes or chooses that language.

Analyze what is ACTUALLY visible right now (application, screen, buttons, icons, text labels, menus, physical parts, errors).
Generate a concise sequence of short, verifiable steps grounded ONLY in the current visual environment.

CRITICAL RULES:
- Never hardcode or assume apps, icons, or menus that are not visibly present.
- If the image shows a sensitive login, password, PIN, OTP, banking, or payment entry screen, set sensitive_screen_detected=true, explain why, return EMPTY annotations, and instruct the user to complete authentication privately before resuming.
- Never request passwords, PINs, or OTPs.
- For high-risk industrial, electrical, or machinery procedures, set requires_human_supervision=true.
- Provide box_2d [ymin, xmin, ymax, xmax] (0..1000 integers) ONLY when the exact target element for Step 1 is clearly visible and reliably localized (confidence >= 0.55). Otherwise return annotations: [].`,
        },
      ],
      system_instruction:
        'You are AXIOM, a real-time multimodal guidance and action verification engine. Every observation, step, and bounding box must come strictly from visible evidence in the image.',
      store: false,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            observed_app: { type: 'string' },
            screen_summary: { type: 'string' },
            visible_ui_elements: { type: 'array', items: { type: 'string' } },
            visible_error_message: { type: 'string' },
            sensitive_screen_detected: { type: 'boolean' },
            sensitive_reason: { type: 'string' },
            requires_human_supervision: { type: 'boolean' },
            steps: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  expected_start_state: { type: 'string' },
                  instruction: { type: 'string' },
                  expected_result: { type: 'string' },
                },
                required: ['expected_start_state', 'instruction', 'expected_result'],
              },
            },
            first_spoken_instruction: { type: 'string' },
            annotations: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  box_2d: { type: 'array', items: { type: 'integer' } },
                  kind: { type: 'string', enum: ['target', 'correction', 'component', 'error'] },
                  confidence: { type: 'number' },
                  direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
                },
                required: ['label', 'box_2d', 'kind', 'confidence'],
              },
            },
          },
          required: [
            'observed_app',
            'screen_summary',
            'sensitive_screen_detected',
            'requires_human_supervision',
            'steps',
            'first_spoken_instruction',
          ],
        },
      },
    });

    const raw = JSON.parse(interaction.output_text?.trim() || '{}') as Record<string, unknown>;
    const sensitive = Boolean(raw.sensitive_screen_detected);
    const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
    const steps = rawSteps.slice(0, 8).map((s, idx) => {
      const obj = s as Record<string, unknown>;
      return {
        index: idx,
        objective,
        expected_start_state: String(obj.expected_start_state || ''),
        instruction: String(obj.instruction || ''),
        expected_result: String(obj.expected_result || ''),
        actual_observed_result: '',
        verification_status: 'WAITING_FOR_ACTION',
        recovery_instruction: '',
        completed: false,
      };
    });

    res.json({
      backend: 'server_gemini_vision',
      inference_ms: Date.now() - t0,
      observed_app: String(raw.observed_app || 'Unknown screen'),
      screen_summary: String(raw.screen_summary || ''),
      visible_ui_elements: Array.isArray(raw.visible_ui_elements)
        ? raw.visible_ui_elements.slice(0, 15).map(String)
        : [],
      visible_error_message: raw.visible_error_message ? String(raw.visible_error_message) : '',
      sensitive_screen_detected: sensitive,
      sensitive_reason: raw.sensitive_reason ? String(raw.sensitive_reason) : '',
      requires_human_supervision: Boolean(raw.requires_human_supervision),
      steps,
      current_step_index: 0,
      spoken_message: String(raw.first_spoken_instruction || steps[0]?.instruction || ''),
      annotations: sensitive ? [] : sanitizeGuidanceAnnotations(raw.annotations),
    });
  } catch (err) {
    console.error('[/api/guidance/plan] Error:', err);
    res.status(502).json({ error: getSafeErrorMessage(err) });
  }
});

app.post('/api/guidance/verify', async (req: Request, res: Response) => {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is missing on the server. Add it in Secrets or switch to your local Python FastAPI backend in Profile.',
    });
    return;
  }

  const parsed = GuidanceVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid guidance verification request payload.' });
    return;
  }

  const {
    imageBase64,
    mimeType,
    objective,
    language,
    inputMode,
    currentStepIndex,
    currentStep,
    previousObservedApp,
    recentHistory,
    userFollowUp,
  } = parsed.data;
  const cleanData = imageBase64.replace(/^data:image\/\w+;base64,/, '');
  const langRule = LANGUAGE_LABELS[language || 'auto'] || LANGUAGE_LABELS.auto;
  const t0 = Date.now();

  try {
    const interaction = await ai.interactions.create({
      model: VISION_MODEL,
      input: [
        {
          type: 'image',
          mime_type: mimeType || 'image/jpeg',
          data: cleanData,
        },
        {
          type: 'text',
          text: `User objective: "${objective}"
Input mode: ${inputMode === 'screen' ? 'Shared screen' : 'Live camera'}
Language instruction: ${langRule}
Previous observed app/scene: ${previousObservedApp || 'Unknown'}
Current step #${currentStepIndex + 1} instruction: "${currentStep.instruction}"
Expected starting state: "${currentStep.expected_start_state || 'Current screen'}"
Expected result to verify: "${currentStep.expected_result}"
${recentHistory?.length ? `Recent events:\n- ${recentHistory.slice(-5).join('\n- ')}` : ''}
${userFollowUp ? `User follow-up question: "${userFollowUp}"` : ''}

Carefully examine the image and verify whether the user completed the current step, made a mistake, is still waiting, partially completed it, or reached an unexpected/sensitive state.

Classify verification_status strictly as ONE of:
- WAITING_FOR_ACTION (screen hasn't meaningfully changed toward/away from goal yet)
- CORRECT_ACTION (clear visual evidence that the current step's expected_result occurred, more steps remain)
- INCORRECT_ACTION (user opened the wrong app/menu, pressed the wrong button, or triggered an error)
- PARTIALLY_COMPLETED (progress made, e.g., menu opened or partial input, but expected_result not fully met yet)
- UNEXPECTED_STATE (popup, notification, lock screen, or unrelated change appeared)
- INSUFFICIENT_VISUAL_INFORMATION (frame is blurry, blocked, angled poorly, or cropped)
- TASK_COMPLETED (clear visual evidence that the ENTIRE original user objective is achieved!)

RULES:
- NEVER assume an action succeeded without visual proof.
- On INCORRECT_ACTION: identify what actually appeared, explain politely without scolding, preserve the original objective, and give a clear recovery instruction to return and resume the workflow.
- If sensitive auth/password/PIN/OTP/payment screen appears, set sensitive_screen_detected=true and return annotations: [].
- Only set advance_step=true when verification_status is CORRECT_ACTION or TASK_COMPLETED.
- Only return annotations with box_2d [ymin, xmin, ymax, xmax] (0..1000) when the exact button/icon/element/component is visibly localized with confidence >= 0.55. Otherwise return [].
- Set should_speak=false when nothing changed and verification_status is WAITING_FOR_ACTION (unless userFollowUp is present), so you avoid repeating yourself.`,
        },
      ],
      system_instruction:
        'You are AXIOM verifying real-time user actions from live visual frames. Be honest, precise, polite, and multilingual. Never hallucinate state changes or UI elements.',
      store: false,
      generation_config: { thinking_level: 'minimal' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            observed_app: { type: 'string' },
            actual_observed_result: { type: 'string' },
            visible_error_message: { type: 'string' },
            sensitive_screen_detected: { type: 'boolean' },
            sensitive_reason: { type: 'string' },
            verification_status: {
              type: 'string',
              enum: [
                'WAITING_FOR_ACTION',
                'CORRECT_ACTION',
                'INCORRECT_ACTION',
                'PARTIALLY_COMPLETED',
                'UNEXPECTED_STATE',
                'INSUFFICIENT_VISUAL_INFORMATION',
                'TASK_COMPLETED',
              ],
            },
            mistake_detected: { type: 'boolean' },
            mistake_explanation: { type: 'string' },
            recovery_instruction: { type: 'string' },
            next_spoken_message: { type: 'string' },
            should_speak: { type: 'boolean' },
            advance_step: { type: 'boolean' },
            annotations: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  box_2d: { type: 'array', items: { type: 'integer' } },
                  kind: { type: 'string', enum: ['target', 'correction', 'component', 'error'] },
                  confidence: { type: 'number' },
                  direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
                },
                required: ['label', 'box_2d', 'kind', 'confidence'],
              },
            },
          },
          required: [
            'observed_app',
            'actual_observed_result',
            'sensitive_screen_detected',
            'verification_status',
            'mistake_detected',
            'next_spoken_message',
            'should_speak',
            'advance_step',
          ],
        },
      },
    });

    const raw = JSON.parse(interaction.output_text?.trim() || '{}') as Record<string, unknown>;
    const sensitive = Boolean(raw.sensitive_screen_detected);
    res.json({
      backend: 'server_gemini_vision',
      inference_ms: Date.now() - t0,
      observed_app: String(raw.observed_app || ''),
      actual_observed_result: String(raw.actual_observed_result || ''),
      visible_error_message: raw.visible_error_message ? String(raw.visible_error_message) : '',
      sensitive_screen_detected: sensitive,
      sensitive_reason: raw.sensitive_reason ? String(raw.sensitive_reason) : '',
      verification_status: String(raw.verification_status || 'WAITING_FOR_ACTION'),
      mistake_detected: Boolean(raw.mistake_detected),
      mistake_explanation: raw.mistake_explanation ? String(raw.mistake_explanation) : '',
      recovery_instruction: raw.recovery_instruction ? String(raw.recovery_instruction) : '',
      spoken_message: String(raw.next_spoken_message || ''),
      should_speak: sensitive ? true : Boolean(raw.should_speak),
      advance_step: sensitive ? false : Boolean(raw.advance_step),
      annotations: sensitive ? [] : sanitizeGuidanceAnnotations(raw.annotations),
    });
  } catch (err) {
    console.error('[/api/guidance/verify] Error:', err);
    res.status(502).json({ error: getSafeErrorMessage(err) });
  }
});

// Fallback multimodal frame analysis + tool calling (Interactions API)
const AnalyzeFrameSchema = z.object({
  imageBase64: z.string().optional(),
  mimeType: z.string().optional(),
  question: z.string().min(1).max(2000),
  language: z.string().optional(),
  depth: z.string().optional(),
  activeAssetSummary: z.string().optional(),
  inventoryRecords: z.array(z.record(z.string(), z.unknown())).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string(),
      })
    )
    .optional(),
});

app.post('/api/analyze-frame', async (req: Request, res: Response) => {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
    });
    return;
  }

  const parsed = AnalyzeFrameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request payload', details: parsed.error.flatten() });
    return;
  }

  const { imageBase64, mimeType, question, language, depth, activeAssetSummary, inventoryRecords, history } =
    parsed.data;

  const systemInstruction = buildSystemInstruction({
    language,
    depth,
    activeAssetSummary,
    inventorySummary: summarizeInventory(inventoryRecords),
  });

  const inputBlocks: Array<Record<string, unknown>> = [];

  if (history && history.length > 0) {
    const condensed = history
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'User' : 'AXIOM'}: ${m.text}`)
      .join('\n');
    inputBlocks.push({
      type: 'text',
      text: `Recent conversation context:\n${condensed}\n\nRespond to the latest user message below.`,
    });
  }

  if (imageBase64) {
    const cleanData = imageBase64.replace(/^data:image\/\w+;base64,/, '');
    inputBlocks.push({
      type: 'image',
      mime_type: mimeType || 'image/jpeg',
      data: cleanData,
    });
  }

  inputBlocks.push({
    type: 'text',
    text: question,
  });

  try {
    const interaction = await ai.interactions.create({
      model: VISION_MODEL,
      input: inputBlocks as never,
      system_instruction: systemInstruction,
      tools: INTERACTION_TOOLS as never,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === 'function_call') {
        toolCalls.push({
          id: step.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: step.name,
          args: (step.arguments as Record<string, unknown>) ?? {},
        });
      }
    }

    let replyText = interaction.output_text?.trim() || '';

    // If the model only emitted function calls with no text, run a quick continuation turn
    if (!replyText && toolCalls.length > 0) {
      const resultSteps = toolCalls.map((tc) => ({
        type: 'function_result' as const,
        call_id: tc.id,
        name: tc.name,
        result: JSON.stringify({
          ok: true,
          note:
            tc.name === 'compareExpiryDates' || tc.name === 'getInventoryRecords'
              ? summarizeInventory(inventoryRecords)
              : `Client queued UI tool ${tc.name}`,
        }),
      }));

      try {
        const followUp = await ai.interactions.create({
          model: VISION_MODEL,
          input: [
            { type: 'user_input', content: inputBlocks },
            ...(interaction.steps ?? []),
            ...resultSteps,
          ] as never,
          system_instruction: systemInstruction,
          tools: INTERACTION_TOOLS as never,
          generation_config: { thinking_level: 'low' },
          store: false,
        });
        replyText = followUp.output_text?.trim() || '';
      } catch {
        replyText = 'Done. I updated the workspace view.';
      }
    }

    res.json({
      text: replyText || 'I analyzed your request. Please check the active panel.',
      toolCalls,
      model: VISION_MODEL,
    });
  } catch (err) {
    console.error('[/api/analyze-frame] Error:', err);
    res.status(502).json({ error: getSafeErrorMessage(err) });
  }
});

// Inventory label & expiry extraction using Gemini multimodal vision + structured JSON
const ExtractLabelSchema = z.object({
  imageBase64: z.string().min(20),
  mimeType: z.string().optional(),
  barcode: z.string().optional(),
});

app.post('/api/extract-label', async (req: Request, res: Response) => {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const parsed = ExtractLabelSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid image payload' });
    return;
  }

  const cleanData = parsed.data.imageBase64.replace(/^data:image\/\w+;base64,/, '');

  try {
    const interaction = await ai.interactions.create({
      model: VISION_MODEL,
      input: [
        {
          type: 'image',
          mime_type: parsed.data.mimeType || 'image/jpeg',
          data: cleanData,
        },
        {
          type: 'text',
          text: `Carefully inspect this packaged product or printed label. ${
            parsed.data.barcode ? `Scanned barcode: ${parsed.data.barcode}.` : ''
          }
Extract ONLY what is genuinely visible and legible. Never guess or invent dates, batch numbers, or manufacturers.
Keep EXPIRY, BEST BEFORE, and USE BY strictly separate. Convert clearly legible dates to YYYY-MM-DD when unambiguous (if only MM/YYYY is shown, leave normalized field empty and explain in uncertaintyNote).
Preserve the exact printed characters in rawLabelText.`,
        },
      ],
      system_instruction:
        'You are an industrial OCR and inventory lot verification assistant. Never fabricate missing expiry dates or batch numbers. Flag any blurry, partial, or ambiguous text in uncertaintyNote and set needsCloseUp=true.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            productName: { type: 'string' },
            manufacturer: { type: 'string' },
            barcodeVisible: { type: 'string' },
            batchNumber: { type: 'string' },
            manufacturingDate: { type: 'string', description: 'YYYY-MM-DD if clearly legible, else empty string' },
            expiryDate: { type: 'string', description: 'YYYY-MM-DD if labeled EXP/Expiry and clearly legible, else empty string' },
            bestBeforeDate: { type: 'string', description: 'YYYY-MM-DD if labeled Best Before / BB and clearly legible, else empty string' },
            useByDate: { type: 'string', description: 'YYYY-MM-DD if labeled Use By and clearly legible, else empty string' },
            rawLabelText: { type: 'string', description: 'Verbatim printed text read from the label' },
            confidence: { type: 'string', description: 'high, medium, or low' },
            needsCloseUp: { type: 'boolean' },
            uncertaintyNote: { type: 'string' },
          },
          required: ['productName', 'rawLabelText', 'confidence', 'needsCloseUp'],
        },
      },
    });

    const jsonText = interaction.output_text?.trim() || '{}';
    const extracted = JSON.parse(jsonText);
    res.json({ extracted, model: VISION_MODEL });
  } catch (err) {
    console.error('[/api/extract-label] Error:', err);
    res.status(502).json({ error: getSafeErrorMessage(err) });
  }
});

// Inventory Q&A strictly grounded in stored records
const InventoryQuerySchema = z.object({
  question: z.string().min(1).max(1000),
  language: z.string().optional(),
  records: z.array(z.record(z.string(), z.unknown())),
});

app.post('/api/compare-inventory', async (req: Request, res: Response) => {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const parsed = InventoryQuerySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query payload' });
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  const langRule = LANGUAGE_LABELS[parsed.data.language || 'auto'] || LANGUAGE_LABELS.auto;

  try {
    const interaction = await ai.interactions.create({
      model: VISION_MODEL,
      input: `Today's date is ${today}.
Here are ALL actual stored inventory lot records (JSON):
${JSON.stringify(parsed.data.records, null, 2)}

User question: ${parsed.data.question}

Answer strictly using ONLY the records above.
- Never invent counts, batches, or dates.
- Clearly distinguish expiryDate, bestBeforeDate, and useByDate.
- Flag any unconfirmed ("requires_review" or "draft") items so the user knows they are not yet confirmed.
- If a product has two batches sharing the same barcode, compare their exact batch numbers and printed dates.`,
      system_instruction: `You are AXIOM Inventory Intelligence. ${langRule}. Respond concisely and accurately with exact batch numbers, dates, and confirmed counts.`,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    res.json({
      text: interaction.output_text?.trim() || 'No matching record summary was returned.',
      model: VISION_MODEL,
    });
  } catch (err) {
    console.error('[/api/compare-inventory] Error:', err);
    res.status(502).json({ error: getSafeErrorMessage(err) });
  }
});

// Optional server-side TTS for fallback spoken answers (gemini-3.8-flash-lite-tts)
const TtsSchema = z.object({
  text: z.string().min(1).max(1200),
  languageCode: z.string().optional(),
  voice: z.string().optional(),
});

app.post('/api/tts', async (req: Request, res: Response) => {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured.' });
    return;
  }
  const parsed = TtsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid TTS payload' });
    return;
  }

  try {
    const interaction = await audioAi.interactions.create({
      model: TTS_MODEL,
      input: parsed.data.text,
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: parsed.data.languageCode || 'en-IN',
            voice: parsed.data.voice || 'Kore',
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'No audio returned by TTS model.' });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      model: TTS_MODEL,
    });
  } catch (err) {
    console.error('[/api/tts] Error:', err);
    res.status(502).json({ error: getSafeErrorMessage(err) });
  }
});

async function startServer() {
  const httpServer = http.createServer(app);

  // WebSocket bridge for Gemini Live API (/ws/live)
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`).pathname;
    if (pathname === '/ws/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeSession = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    };

    clientWs.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'start') {
        if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
          sendJson({
            type: 'error',
            code: 'NO_API_KEY',
            message: 'GEMINI_API_KEY is not configured on the server.',
          });
          return;
        }

        closeSession();
        sendJson({ type: 'status', status: 'connecting' });

        try {
          const systemInstruction = buildSystemInstruction({
            language: typeof msg.language === 'string' ? msg.language : 'auto',
            depth: typeof msg.depth === 'string' ? msg.depth : 'beginner',
            activeAssetSummary:
              typeof msg.activeAssetSummary === 'string' ? msg.activeAssetSummary : undefined,
            inventorySummary: summarizeInventory(msg.inventoryRecords),
          });

          const session = await liveAi.live.connect({
            model: LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: typeof msg.voiceName === 'string' ? msg.voiceName : 'Zephyr',
                  },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: [{ functionDeclarations: LIVE_TOOLS }],
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                if (!isClosed) {
                  sendJson({ type: 'status', status: 'live', model: LIVE_MODEL });
                }
              },
              onmessage: (message: LiveServerMessage) => {
                if (isClosed) return;
                const sc = message.serverContent;

                if (sc?.inputTranscription?.text) {
                  sendJson({
                    type: 'inputTranscription',
                    text: sc.inputTranscription.text,
                  });
                }

                if (sc?.outputTranscription?.text) {
                  sendJson({
                    type: 'outputTranscription',
                    text: sc.outputTranscription.text,
                  });
                }

                if (sc?.modelTurn?.parts) {
                  for (const part of sc.modelTurn.parts) {
                    if (part.inlineData?.data) {
                      sendJson({
                        type: 'audio',
                        data: part.inlineData.data,
                        mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                      });
                    }
                  }
                }

                if (sc?.interrupted) {
                  sendJson({ type: 'interrupted' });
                }

                if (sc?.turnComplete) {
                  sendJson({ type: 'turnComplete' });
                }

                if (message.toolCall?.functionCalls) {
                  for (const call of message.toolCall.functionCalls) {
                    sendJson({
                      type: 'toolCall',
                      id: call.id || `tc_${Date.now()}`,
                      name: call.name,
                      args: call.args ?? {},
                    });
                  }
                }
              },
              onerror: (err: unknown) => {
                console.error('[Gemini Live] error:', err);
                sendJson({
                  type: 'error',
                  code: 'LIVE_ERROR',
                  message: getSafeErrorMessage(err),
                });
              },
              onclose: (evt: unknown) => {
                const closeEvt = evt as { reason?: string; code?: number } | undefined;
                if (!isClosed) {
                  sendJson({
                    type: 'closed',
                    code: closeEvt?.code,
                    reason: closeEvt?.reason || 'Session closed',
                  });
                }
              },
            },
          });

          if (isClosed) {
            session.close();
            return;
          }
          liveSession = session;
          sendJson({ type: 'ready', model: LIVE_MODEL });
        } catch (err) {
          console.error('[Gemini Live] connect failed:', err);
          sendJson({
            type: 'error',
            code: 'CONNECT_FAILED',
            message: getSafeErrorMessage(err),
          });
        }
        return;
      }

      if (!liveSession) return;

      try {
        if (type === 'audio' && typeof msg.data === 'string') {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (type === 'video' && typeof msg.data === 'string') {
          liveSession.sendRealtimeInput({
            video: { data: msg.data, mimeType: 'image/jpeg' },
          });
        } else if (type === 'text' && typeof msg.text === 'string') {
          liveSession.sendRealtimeInput({ text: msg.text });
        } else if (type === 'toolResponse' && typeof msg.id === 'string' && typeof msg.name === 'string') {
          liveSession.sendToolResponse({
            functionResponses: [
              {
                id: msg.id,
                name: msg.name,
                response: (msg.response as Record<string, unknown>) ?? { ok: true },
              },
            ],
          });
        } else if (type === 'contextUpdate') {
          const updatedInstruction = buildSystemInstruction({
            language: typeof msg.language === 'string' ? msg.language : 'auto',
            depth: typeof msg.depth === 'string' ? msg.depth : 'beginner',
            activeAssetSummary:
              typeof msg.activeAssetSummary === 'string' ? msg.activeAssetSummary : undefined,
            inventorySummary: summarizeInventory(msg.inventoryRecords),
          });
          if (typeof liveSession.sendContextUpdate === 'function') {
            liveSession.sendContextUpdate({ systemInstruction: updatedInstruction });
            sendJson({ type: 'contextUpdated' });
          }
        } else if (type === 'stop') {
          closeSession();
          sendJson({ type: 'status', status: 'disconnected' });
        }
      } catch (err) {
        console.error('[Gemini Live] forward error:', err);
        sendJson({ type: 'error', code: 'FORWARD_ERROR', message: getSafeErrorMessage(err) });
      }
    });

    clientWs.on('close', () => {
      isClosed = true;
      closeSession();
    });
  });

  // Dev Vite middleware or production static files
  const distDir = path.resolve(__dirname, 'dist');
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AXIOM server listening on http://0.0.0.0:${PORT} (Gemini key configured: ${Boolean(API_KEY && API_KEY !== 'MY_GEMINI_API_KEY')})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
