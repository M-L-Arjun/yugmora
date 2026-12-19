export type NavTab = 'live' | 'guide' | 'explore' | 'inventory' | 'workspace' | 'profile';

export type LanguageCode =
  | 'auto'
  | 'en'
  | 'te'
  | 'hi'
  | 'ta'
  | 'kn'
  | 'ml'
  | 'mr'
  | 'bn'
  | 'gu'
  | 'pa'
  | 'or'
  | 'ur';

export type ExplanationDepth = 'beginner' | 'intermediate' | 'expert';

export type LiveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'live'
  | 'listening'
  | 'analyzing'
  | 'speaking'
  | 'paused'
  | 'fallback';

export type EvidenceType =
  | 'OBSERVED'
  | 'REFERENCED'
  | 'MEASURED'
  | 'CONFIRMED'
  | 'INFERRED'
  | 'ILLUSTRATIVE';

export interface EvidenceSource {
  type: EvidenceType;
  label: string;
  detail?: string;
  timestamp?: string;
}

export type SpeakerComponentId =
  | 'outer_grille'
  | 'external_enclosure'
  | 'speaker_driver'
  | 'control_board'
  | 'battery'
  | 'charging_port'
  | 'internal_frame';

export interface ComponentSpec {
  id: string;
  name: string;
  localizedNames?: Partial<Record<LanguageCode, string>>;
  category: string;
  role: string;
  explanations: {
    beginner: string;
    intermediate: string;
    expert: string;
  };
  workingPrinciple: string;
  connections: string[];
  connectionLabels: string[];
  specs: Array<{ label: string; value: string; evidence: EvidenceType }>;
  safetyNote?: string;
  evidence: EvidenceType;
  explodeOffset: [number, number, number];
  focusCameraOffset: [number, number, number];
  materialLabel: string;
}

export interface TrainingStep {
  id: string;
  title: string;
  componentId: string;
  instruction: string;
  checkpointQuestion: string;
  evidence: EvidenceType;
}

export interface AssetRecord {
  assetId: string;
  qrPayload: string;
  name: string;
  category: string;
  manufacturer: string;
  modelNumber: string;
  revision: string;
  purpose: string;
  workingPrinciple: string;
  has3DModel: boolean;
  modelStatus: 'interactive' | 'planned';
  modelKind: 'illustrative_procedural' | 'glb_reference' | 'none';
  modelId?: string;
  evidence: EvidenceType;
  isSampleData: boolean;
  summarySpecs: Array<{ label: string; value: string; evidence: EvidenceType }>;
  documents: Array<{ title: string; revision: string; evidence: EvidenceType }>;
  maintenanceHistory: Array<{
    date: string;
    note: string;
    author: string;
    evidence: EvidenceType;
  }>;
  components: ComponentSpec[];
  trainingGuide: TrainingStep[];
}

export interface RecognitionOverlay {
  objectName: string;
  category?: string;
  manufacturer?: string | null;
  modelNumber?: string | null;
  purpose?: string;
  workingPrinciple?: string;
  visibleComponents?: string[];
  confidence: 'high' | 'medium' | 'low';
  uncertaintyGuidance?: string[];
  matchedAssetId?: string | null;
  evidence: EvidenceType;
  sources: EvidenceSource[];
  timestamp: string;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  text: string;
  language?: LanguageCode;
  timestamp: string;
  evidence?: EvidenceType;
  toolName?: string;
}

export type SupportedModelId =
  | 'water_bottle'
  | 'smartphone'
  | 'tablet'
  | 'laptop'
  | 'bluetooth_speaker'
  | 'electric_motor';

export type VisionBackendMode = 'server_gemini_vision' | 'python_fastapi';

export interface DetectedObject {
  id: number;
  tracking_id?: number;
  label: string;
  category: string;
  confidence: number;
  normalized_box: [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1
  bounding_box: [number, number, number, number]; // pixel or 0..1000 [x1, y1, x2, y2]
  explanation?: string;
  uncertainty_note?: string;
  secondary_candidates?: Array<{ label: string; score: number }>;
  evidence: EvidenceType;
  detector: string;
  model_id: SupportedModelId | null;
  model_available: boolean;
  supports_exploded_view: boolean;
  cropDataUrl?: string;
}

export interface DetectionResponse {
  backend: string;
  model?: string;
  inference_ms?: number;
  device?: string;
  fps?: number;
  objects: DetectedObject[];
  message?: string;
  timestamp?: number;
}

export interface PythonHealthStatus {
  ok: boolean;
  url: string;
  status?: string;
  device?: string;
  yolo_loaded?: boolean;
  owlv2_loaded?: boolean;
  clip_loaded?: boolean;
  reconstruction_enabled?: boolean;
  error?: string;
}

export interface ModelDefinition {
  id: SupportedModelId;
  name: string;
  category: string;
  summary: string;
  workingPrinciple: string;
  aliases: string[];
  connectionPairs: Array<[string, string, number]>;
  outerShellIds: string[];
  defaultCameraPos: [number, number, number];
  defaultCameraTarget: [number, number, number];
  evidence: EvidenceType;
  components: ComponentSpec[];
  trainingGuide?: TrainingStep[];
}

export interface Viewer3DState {
  modelId: SupportedModelId | string;
  exploded: number; // 0 (assembled) to 1 (fully exploded)
  transparency: number; // 0 (opaque) to 0.85 (translucent shell)
  selectedComponentId: string | null;
  isolatedComponentId: string | null;
  showConnections: boolean;
  viewMode: 'standard' | 'xray' | 'inspection';
  cameraFocusTarget: string | null;
  resetCounter: number;
}

export type DateLabelKind = 'expiry' | 'best_before' | 'use_by' | 'unknown';

export type InventoryReviewStatus = 'confirmed' | 'requires_review' | 'draft';

export interface InventoryObservation {
  id: string;
  productName: string;
  barcode: string;
  manufacturer: string;
  batchNumber: string;
  manufacturingDate: string; // YYYY-MM-DD or ''
  expiryDate: string; // YYYY-MM-DD or ''
  bestBeforeDate: string; // YYYY-MM-DD or ''
  useByDate: string; // YYYY-MM-DD or ''
  primaryDateKind: DateLabelKind;
  rawLabelText: string;
  quantity: number | null;
  storageLocation: string;
  observedAt: string;
  confirmedBy: string | null;
  confirmedAt: string | null;
  status: InventoryReviewStatus;
  uncertaintyNote?: string;
  evidence: EvidenceType;
  isSampleData: boolean;
}

export type DemoUserRole = 'New Employee' | 'Technical Expert' | 'Inventory Manager';

export interface UserProfile {
  id: string;
  name: string;
  role: DemoUserRole;
  department: string;
  isSampleUser: boolean;
}

export interface ComponentAnnotation {
  id: string;
  assetId: string;
  componentId: string;
  authorName: string;
  authorRole: DemoUserRole;
  note: string;
  createdAt: string;
  evidence: EvidenceType;
}

export interface SavedSession {
  id: string;
  title: string;
  assetId?: string;
  objectName: string;
  language: LanguageCode;
  depth: ExplanationDepth;
  summary: string;
  transcriptCount: number;
  savedAt: string;
  authorName: string;
  authorRole: DemoUserRole;
  evidence: EvidenceType;
  isSampleData: boolean;
  notes?: string;
}

export interface TrainingProgress {
  assetId: string;
  completedStepIds: string[];
  lastStepIndex: number;
  updatedAt: string;
}

export interface ActivityEvent {
  id: string;
  actor: string;
  role: DemoUserRole;
  action: string;
  target: string;
  timestamp: string;
  evidence: EvidenceType;
  isSampleData: boolean;
}

export interface BackendHealth {
  ok: boolean;
  hasGeminiKey: boolean;
  liveModel: string;
  visionModel: string;
  ttsModel: string;
  mode: 'live_ready' | 'fallback_only';
}

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolCallResult {
  ok: boolean;
  message: string;
  data?: Record<string, unknown>;
}

export interface LanguageOption {
  code: LanguageCode;
  englishName: string;
  nativeName: string;
  bcp47: string;
  scriptFamily: string;
  rtl?: boolean;
  browserVoiceHint: string;
}

export interface ServerpodAdapterStatus {
  adapterName: string;
  connectedToServerpod: boolean;
  storageMode: 'local_demo' | 'serverpod_cloud';
  endpointHint: string;
}

// =========================================================================
// REAL-TIME AI GUIDANCE & ACTION VERIFICATION TYPES
// =========================================================================

export type GuidanceInputMode = 'camera' | 'screen';

export type GuidanceVerificationStatus =
  | 'WAITING_FOR_ACTION'
  | 'CORRECT_ACTION'
  | 'INCORRECT_ACTION'
  | 'PARTIALLY_COMPLETED'
  | 'UNEXPECTED_STATE'
  | 'INSUFFICIENT_VISUAL_INFORMATION'
  | 'TASK_COMPLETED';

export interface GuidanceAnnotation {
  label: string;
  normalized_box: [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1
  kind: 'target' | 'correction' | 'component' | 'error';
  confidence: number;
  direction?: 'up' | 'down' | 'left' | 'right';
}

export interface GuidanceStep {
  index: number;
  objective: string;
  expected_start_state: string;
  instruction: string;
  expected_result: string;
  actual_observed_result: string;
  verification_status: GuidanceVerificationStatus;
  recovery_instruction: string;
  completed: boolean;
}

export interface GuidanceEvent {
  id: string;
  timestamp: string;
  kind: 'plan' | 'verify' | 'mistake' | 'recovery' | 'privacy' | 'complete' | 'followup';
  status: GuidanceVerificationStatus | 'SENSITIVE_PAUSED';
  message: string;
  observedApp?: string;
}

export interface GuidancePlanResponse {
  backend: string;
  inference_ms?: number;
  observed_app: string;
  screen_summary: string;
  visible_ui_elements?: string[];
  visible_error_message?: string;
  sensitive_screen_detected: boolean;
  sensitive_reason?: string;
  requires_human_supervision?: boolean;
  steps: GuidanceStep[];
  current_step_index: number;
  spoken_message: string;
  annotations: GuidanceAnnotation[];
}

export interface GuidanceVerifyResponse {
  backend: string;
  inference_ms?: number;
  observed_app: string;
  actual_observed_result: string;
  visible_error_message?: string;
  sensitive_screen_detected: boolean;
  sensitive_reason?: string;
  verification_status: GuidanceVerificationStatus;
  mistake_detected: boolean;
  mistake_explanation?: string;
  recovery_instruction?: string;
  spoken_message: string;
  should_speak: boolean;
  advance_step: boolean;
  annotations: GuidanceAnnotation[];
  change_score?: number;
}
