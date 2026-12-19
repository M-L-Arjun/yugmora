import {
  SAMPLE_ACTIVITY,
  SAMPLE_ANNOTATIONS,
  SAMPLE_ASSETS,
  SAMPLE_INVENTORY,
  SAMPLE_SESSIONS,
} from '../data/sampleAssets';
import type {
  ActivityEvent,
  AssetRecord,
  BackendHealth,
  ComponentAnnotation,
  ComponentSpec,
  InventoryObservation,
  SavedSession,
  ServerpodAdapterStatus,
  TrainingProgress,
} from '../types/axiom';

/**
 * Typed Backend Adapter designed for seamless replacement with a real Serverpod + PostgreSQL client.
 * When Serverpod endpoints are not configured, AXIOM uses LocalDemoAdapter backed by localStorage
 * and explicitly labels records as local demonstration storage.
 */
export interface BackendAdapter {
  getStatus(): ServerpodAdapterStatus;
  getHealth(): Promise<BackendHealth>;
  resolveScan(rawCode: string): Promise<{ asset: AssetRecord | null; matched: boolean; rawCode: string }>;
  listAssets(): Promise<AssetRecord[]>;
  getAssetModel(assetId: string): Promise<AssetRecord | null>;
  getPartContext(assetId: string, componentId: string): Promise<ComponentSpec | null>;
  listInventory(): Promise<InventoryObservation[]>;
  submitDateObservation(observation: Omit<InventoryObservation, 'id' | 'observedAt'>): Promise<InventoryObservation>;
  confirmObservation(id: string, confirmerName: string, updates?: Partial<InventoryObservation>): Promise<InventoryObservation | null>;
  deleteObservation(id: string): Promise<void>;
  startLiveSession(): { wsUrl: string };
  saveSession(session: Omit<SavedSession, 'id' | 'savedAt'>): Promise<SavedSession>;
  deleteSession(id: string): Promise<void>;
  listSessions(): Promise<SavedSession[]>;
  listAnnotations(assetId?: string): Promise<ComponentAnnotation[]>;
  addAnnotation(annotation: Omit<ComponentAnnotation, 'id' | 'createdAt'>): Promise<ComponentAnnotation>;
  getTrainingProgress(assetId: string): Promise<TrainingProgress | null>;
  saveTrainingProgress(progress: TrainingProgress): Promise<TrainingProgress>;
  listActivity(): Promise<ActivityEvent[]>;
  watchGallery(listener: (sessions: SavedSession[]) => void): () => void;
  resetDemoData(): Promise<void>;
}

const KEYS = {
  inventory: 'axiom_demo_inventory_v1',
  sessions: 'axiom_demo_sessions_v1',
  annotations: 'axiom_demo_annotations_v1',
  activity: 'axiom_demo_activity_v1',
  training: 'axiom_demo_training_v1',
};

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStore<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors gracefully
  }
}

class LocalDemoAdapter implements BackendAdapter {
  private galleryListeners = new Set<(sessions: SavedSession[]) => void>();

  getStatus(): ServerpodAdapterStatus {
    return {
      adapterName: 'LocalDemoAdapter (Browser Storage)',
      connectedToServerpod: false,
      storageMode: 'local_demo',
      endpointHint: 'Set VITE_SERVERPOD_URL when connecting a live Serverpod + PostgreSQL backend.',
    };
  }

  async getHealth(): Promise<BackendHealth> {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) throw new Error('Health check failed');
      return (await res.json()) as BackendHealth;
    } catch {
      return {
        ok: false,
        hasGeminiKey: false,
        liveModel: 'gemini-4-live',
        visionModel: 'gemini-helium',
        ttsModel: 'gemini-3.8-flash-lite-tts',
        mode: 'fallback_only',
      };
    }
  }

  async resolveScan(rawCode: string): Promise<{ asset: AssetRecord | null; matched: boolean; rawCode: string }> {
    const normalized = rawCode.trim().toUpperCase();
    // Strict lookup: unknown QR codes must NEVER silently load a sample object
    const found = SAMPLE_ASSETS.find(
      (a) =>
        a.qrPayload.toUpperCase() === normalized ||
        a.assetId.toUpperCase() === normalized ||
        normalized === `AXIOM:${a.assetId.toUpperCase()}` ||
        normalized.endsWith(`/ASSETS/${a.assetId.toUpperCase()}`)
    );
    return {
      asset: found ?? null,
      matched: Boolean(found),
      rawCode: rawCode.trim(),
    };
  }

  async listAssets(): Promise<AssetRecord[]> {
    return SAMPLE_ASSETS;
  }

  async getAssetModel(assetId: string): Promise<AssetRecord | null> {
    const upper = assetId.trim().toUpperCase();
    return (
      SAMPLE_ASSETS.find((a) => a.assetId.toUpperCase() === upper || a.modelId === assetId.trim()) ?? null
    );
  }

  async getPartContext(assetId: string, componentId: string): Promise<ComponentSpec | null> {
    const asset = await this.getAssetModel(assetId);
    if (!asset) return null;
    return asset.components.find((c) => c.id === componentId) ?? null;
  }

  async listInventory(): Promise<InventoryObservation[]> {
    return readStore<InventoryObservation[]>(KEYS.inventory, SAMPLE_INVENTORY);
  }

  async submitDateObservation(
    observation: Omit<InventoryObservation, 'id' | 'observedAt'>
  ): Promise<InventoryObservation> {
    const all = await this.listInventory();
    const record: InventoryObservation = {
      ...observation,
      id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      observedAt: new Date().toISOString(),
    };
    const next = [record, ...all];
    writeStore(KEYS.inventory, next);

    await this.pushActivity({
      actor: observation.confirmedBy || 'Local Operator',
      role: 'Inventory Manager',
      action:
        observation.status === 'confirmed'
          ? `Confirmed lot ${observation.batchNumber || 'unnumbered'}`
          : 'Logged observation for review',
      target: observation.productName,
      evidence: observation.evidence,
      isSampleData: false,
    });
    return record;
  }

  async confirmObservation(
    id: string,
    confirmerName: string,
    updates?: Partial<InventoryObservation>
  ): Promise<InventoryObservation | null> {
    const all = await this.listInventory();
    let updatedRecord: InventoryObservation | null = null;
    const next = all.map((item) => {
      if (item.id !== id) return item;
      updatedRecord = {
        ...item,
        ...updates,
        status: 'confirmed',
        confirmedBy: confirmerName,
        confirmedAt: new Date().toISOString(),
        evidence: 'CONFIRMED',
      };
      return updatedRecord;
    });
    writeStore(KEYS.inventory, next);
    if (updatedRecord) {
      const rec: InventoryObservation = updatedRecord;
      await this.pushActivity({
        actor: confirmerName,
        role: 'Inventory Manager',
        action: `Confirmed lot ${rec.batchNumber || 'unnumbered'}`,
        target: rec.productName,
        evidence: 'CONFIRMED',
        isSampleData: false,
      });
    }
    return updatedRecord;
  }

  async deleteObservation(id: string): Promise<void> {
    const all = await this.listInventory();
    writeStore(
      KEYS.inventory,
      all.filter((i) => i.id !== id)
    );
  }

  startLiveSession(): { wsUrl: string } {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return { wsUrl: `${protocol}//${window.location.host}/ws/live` };
  }

  async listSessions(): Promise<SavedSession[]> {
    return readStore<SavedSession[]>(KEYS.sessions, SAMPLE_SESSIONS);
  }

  async saveSession(session: Omit<SavedSession, 'id' | 'savedAt'>): Promise<SavedSession> {
    const all = await this.listSessions();
    const record: SavedSession = {
      ...session,
      id: `ses_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      savedAt: new Date().toISOString(),
    };
    const next = [record, ...all];
    writeStore(KEYS.sessions, next);
    await this.pushActivity({
      actor: session.authorName,
      role: session.authorRole,
      action: 'Saved inspection session',
      target: session.objectName,
      evidence: session.evidence,
      isSampleData: false,
    });
    this.galleryListeners.forEach((cb) => cb(next));
    return record;
  }

  async deleteSession(id: string): Promise<void> {
    const all = await this.listSessions();
    const next = all.filter((s) => s.id !== id);
    writeStore(KEYS.sessions, next);
    this.galleryListeners.forEach((cb) => cb(next));
  }

  async listAnnotations(assetId?: string): Promise<ComponentAnnotation[]> {
    const all = readStore<ComponentAnnotation[]>(KEYS.annotations, SAMPLE_ANNOTATIONS);
    return assetId ? all.filter((a) => a.assetId === assetId) : all;
  }

  async addAnnotation(
    annotation: Omit<ComponentAnnotation, 'id' | 'createdAt'>
  ): Promise<ComponentAnnotation> {
    const all = readStore<ComponentAnnotation[]>(KEYS.annotations, SAMPLE_ANNOTATIONS);
    const record: ComponentAnnotation = {
      ...annotation,
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    writeStore(KEYS.annotations, [record, ...all]);
    await this.pushActivity({
      actor: annotation.authorName,
      role: annotation.authorRole,
      action: 'Added component note',
      target: `${annotation.assetId} · ${annotation.componentId.replace(/_/g, ' ')}`,
      evidence: annotation.evidence,
      isSampleData: false,
    });
    return record;
  }

  async getTrainingProgress(assetId: string): Promise<TrainingProgress | null> {
    const map = readStore<Record<string, TrainingProgress>>(KEYS.training, {});
    return map[assetId] ?? null;
  }

  async saveTrainingProgress(progress: TrainingProgress): Promise<TrainingProgress> {
    const map = readStore<Record<string, TrainingProgress>>(KEYS.training, {});
    const updated = { ...progress, updatedAt: new Date().toISOString() };
    map[progress.assetId] = updated;
    writeStore(KEYS.training, map);
    return updated;
  }

  async listActivity(): Promise<ActivityEvent[]> {
    return readStore<ActivityEvent[]>(KEYS.activity, SAMPLE_ACTIVITY);
  }

  private async pushActivity(entry: Omit<ActivityEvent, 'id' | 'timestamp'>): Promise<void> {
    const all = await this.listActivity();
    const record: ActivityEvent = {
      ...entry,
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    writeStore(KEYS.activity, [record, ...all].slice(0, 40));
  }

  watchGallery(listener: (sessions: SavedSession[]) => void): () => void {
    this.galleryListeners.add(listener);
    return () => {
      this.galleryListeners.delete(listener);
    };
  }

  async resetDemoData(): Promise<void> {
    Object.values(KEYS).forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore
      }
    });
    this.galleryListeners.forEach((cb) => cb(SAMPLE_SESSIONS));
  }
}

export const backendAdapter: BackendAdapter = new LocalDemoAdapter();
