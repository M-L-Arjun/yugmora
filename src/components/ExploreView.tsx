import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Box,
  CheckCircle2,
  Crosshair,
  EyeOff,
  Focus,
  Layers,
  MessageSquarePlus,
  ShieldAlert,
} from 'lucide-react';
import { MODEL_LIST, getModelDefinition } from '../data/modelRegistry';
import { backendAdapter } from '../services/backendAdapter';
import type {
  ComponentAnnotation,
  DetectedObject,
  ExplanationDepth,
  LanguageCode,
  SupportedModelId,
  TrainingProgress,
  UserProfile,
  Viewer3DState,
} from '../types/axiom';
import { EvidenceBadge } from './EvidenceBadge';
import { Object3DViewer } from './Object3DViewer';

interface ExploreViewProps {
  activeModelId: SupportedModelId | null;
  onSelectModelId: (modelId: SupportedModelId) => void;
  selectedDetection: DetectedObject | null;
  language: LanguageCode;
  depth: ExplanationDepth;
  onChangeDepth: (depth: ExplanationDepth) => void;
  viewerState: Viewer3DState;
  onUpdateViewer: (patch: Partial<Viewer3DState>) => void;
  onResetViewer: () => void;
  onReturnToLive: () => void;
  currentUser: UserProfile;
}

export function ExploreView({
  activeModelId,
  onSelectModelId,
  selectedDetection,
  language,
  depth,
  onChangeDepth,
  viewerState,
  onUpdateViewer,
  onResetViewer,
  onReturnToLive,
  currentUser,
}: ExploreViewProps) {
  const activeModel = getModelDefinition(activeModelId);
  const storageKey = activeModel ? `MODEL:${activeModel.id}` : 'MODEL:none';

  const [panelTab, setPanelTab] = useState<'parts' | 'guide' | 'notes'>('parts');
  const [annotations, setAnnotations] = useState<ComponentAnnotation[]>([]);
  const [noteInput, setNoteInput] = useState('');
  const [training, setTraining] = useState<TrainingProgress>({
    assetId: storageKey,
    completedStepIds: [],
    lastStepIndex: 0,
    updatedAt: new Date().toISOString(),
  });

  useEffect(() => {
    if (!activeModel) return;
    backendAdapter.listAnnotations(storageKey).then(setAnnotations);
    backendAdapter.getTrainingProgress(storageKey).then((saved) => {
      if (saved) setTraining(saved);
      else {
        setTraining({
          assetId: storageKey,
          completedStepIds: [],
          lastStepIndex: 0,
          updatedAt: new Date().toISOString(),
        });
      }
    });
    if (panelTab === 'guide' && (!activeModel.trainingGuide || activeModel.trainingGuide.length === 0)) {
      setPanelTab('parts');
    }
  }, [activeModel, storageKey, panelTab]);

  const selectedComponent =
    activeModel?.components.find((c) => c.id === viewerState.selectedComponentId) || null;

  const isDetectedPerson = selectedDetection?.label.toLowerCase() === 'person';

  const handleToggleCheckpoint = async (stepId: string, idx: number) => {
    if (!activeModel) return;
    const exists = training.completedStepIds.includes(stepId);
    const nextIds = exists
      ? training.completedStepIds.filter((id) => id !== stepId)
      : [...training.completedStepIds, stepId];
    const updated = await backendAdapter.saveTrainingProgress({
      assetId: storageKey,
      completedStepIds: nextIds,
      lastStepIndex: idx,
      updatedAt: new Date().toISOString(),
    });
    setTraining(updated);
  };

  const handleAddAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeModel) return;
    const trimmed = noteInput.trim();
    if (!trimmed) return;
    const compId = selectedComponent?.id || activeModel.components[0]?.id || 'general';
    const created = await backendAdapter.addAnnotation({
      assetId: storageKey,
      componentId: compId,
      authorName: currentUser.name,
      authorRole: currentUser.role,
      note: trimmed,
      evidence: 'CONFIRMED',
    });
    setAnnotations((prev) => [created, ...prev]);
    setNoteInput('');
  };

  const compAnnotations = selectedComponent
    ? annotations.filter((a) => a.componentId === selectedComponent.id)
    : annotations;

  return (
    <div className="flex flex-col lg:flex-row w-full h-full bg-[#0B0D0F] overflow-hidden pb-[64px] md:pb-0">
      {/* PRIMARY 3D VIEWPORT */}
      <div className="relative flex-1 min-h-[46vh] lg:min-h-0 flex flex-col">
        {/* Top bar */}
        <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onReturnToLive}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#101214]/92 border border-white/10 text-xs font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Live Camera
            </button>
            {activeModel && (
              <div className="hidden sm:flex items-center gap-2 px-3 py-2 rounded-lg bg-[#101214]/92 border border-white/10 min-w-0">
                <span className="text-xs font-medium text-[#F5F5F2] truncate">{activeModel.name}</span>
                <EvidenceBadge type={activeModel.evidence} compact />
              </div>
            )}
          </div>

          {/* Explicit 6-model reference library switcher */}
          <select
            aria-label="Select reference 3D model"
            value={activeModel?.id || ''}
            onChange={(e) => {
              if (e.target.value) onSelectModelId(e.target.value as SupportedModelId);
            }}
            className="pointer-events-auto px-3 py-2 rounded-lg bg-[#101214]/92 border border-white/10 text-xs text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE] max-w-[230px]"
          >
            <option value="" className="bg-[#101214]">
              Choose Reference 3D Model…
            </option>
            {MODEL_LIST.map((m) => (
              <option key={m.id} value={m.id} className="bg-[#101214]">
                {m.name} ({m.components.length} parts)
              </option>
            ))}
          </select>
        </div>

        {activeModel ? (
          <Object3DViewer
            model={activeModel}
            viewerState={viewerState}
            onSelectComponent={(compId) =>
              onUpdateViewer({
                selectedComponentId: compId,
                cameraFocusTarget: compId,
              })
            }
            onChangeExploded={(val) => onUpdateViewer({ exploded: val })}
            onToggleTransparency={() =>
              onUpdateViewer({
                transparency: viewerState.transparency > 0.2 ? 0 : 0.72,
                viewMode: viewerState.transparency > 0.2 ? 'standard' : 'xray',
              })
            }
            onToggleConnections={() =>
              onUpdateViewer({ showConnections: !viewerState.showConnections })
            }
            onReset={onResetViewer}
            onClearIsolation={() => onUpdateViewer({ isolatedComponentId: null })}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            {isDetectedPerson ? (
              <>
                <ShieldAlert className="w-11 h-11 text-amber-300/80 mb-4" />
                <h2 className="font-display text-lg font-semibold text-[#F5F5F2]">
                  Person Detected
                </h2>
                <p className="text-sm text-[#9CA3AF] mt-2 max-w-md leading-relaxed">
                  Mechanical exploded 3D views and personal identification are disabled for detected people. Point at a supported object or pick a reference model from the menu below.
                </p>
              </>
            ) : selectedDetection ? (
              <>
                <Layers className="w-10 h-10 text-[#9CA3AF]/60 mb-4" />
                <h2 className="font-display text-lg font-semibold text-[#F5F5F2]">
                  No 3D Model for &ldquo;{selectedDetection.label}&rdquo;
                </h2>
                <p className="text-sm text-[#9CA3AF] mt-2 max-w-md leading-relaxed">
                  AXIOM does not substitute an unrelated object model. Try scanning a water bottle, smartphone, tablet, laptop, Bluetooth speaker, or electric motor — or pick one below to browse manually.
                </p>
              </>
            ) : (
              <>
                <Box className="w-10 h-10 text-[#22D3EE]/70 mb-4" />
                <h2 className="font-display text-lg font-semibold text-[#F5F5F2]">
                  No 3D Model Selected
                </h2>
                <p className="text-sm text-[#9CA3AF] mt-2 max-w-md leading-relaxed">
                  Detect an object in Live Camera, upload a photo, or manually choose one of AXIOM&apos;s 6 illustrative procedural exploded models below.
                </p>
              </>
            )}

            <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-w-xl w-full">
              {MODEL_LIST.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectModelId(m.id)}
                  className="p-3 rounded-xl bg-[#101214] border border-white/10 hover:border-[#22D3EE]/50 text-left transition-colors"
                >
                  <p className="text-xs font-medium text-[#F5F5F2] truncate">{m.name}</p>
                  <p className="text-[11px] text-[#9CA3AF] mt-0.5">{m.components.length} components</p>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* COMPONENT INTELLIGENCE PANEL */}
      <aside className="w-full lg:w-[370px] xl:w-[400px] shrink-0 h-[44vh] lg:h-full bg-[#101214] border-t lg:border-t-0 lg:border-l border-white/[0.08] flex flex-col overflow-hidden">
        {activeModel ? (
          <>
            <div className="px-5 pt-4 pb-3 border-b border-white/[0.08] space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-mono text-[#9CA3AF] truncate">
                    {activeModel.category}
                  </p>
                  <h1 className="font-display text-base font-semibold text-[#F5F5F2] truncate mt-0.5">
                    {activeModel.name}
                  </h1>
                </div>
                <EvidenceBadge type={activeModel.evidence} compact />
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#0B0D0F] border border-white/[0.06]">
                {(['beginner', 'intermediate', 'expert'] as ExplanationDepth[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeDepth(mode)}
                    className={`py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                      depth === mode
                        ? 'bg-[#15181C] text-[#22D3EE]'
                        : 'text-[#9CA3AF] hover:text-[#F5F5F2]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setPanelTab('parts')}
                  className={`pb-2 border-b-2 transition-colors whitespace-nowrap ${
                    panelTab === 'parts'
                      ? 'border-[#22D3EE] text-[#F5F5F2]'
                      : 'border-transparent text-[#9CA3AF] hover:text-[#F5F5F2]'
                  }`}
                >
                  Components ({activeModel.components.length})
                </button>
                {activeModel.trainingGuide && activeModel.trainingGuide.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPanelTab('guide')}
                    className={`pb-2 border-b-2 transition-colors whitespace-nowrap ${
                      panelTab === 'guide'
                        ? 'border-[#22D3EE] text-[#F5F5F2]'
                        : 'border-transparent text-[#9CA3AF] hover:text-[#F5F5F2]'
                    }`}
                  >
                    Guide
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPanelTab('notes')}
                  className={`pb-2 border-b-2 transition-colors whitespace-nowrap ${
                    panelTab === 'notes'
                      ? 'border-[#22D3EE] text-[#F5F5F2]'
                      : 'border-transparent text-[#9CA3AF] hover:text-[#F5F5F2]'
                  }`}
                >
                  Notes ({annotations.length})
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {panelTab === 'parts' && (
                <>
                  {selectedComponent ? (
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[11px] text-[#22D3EE] font-medium">
                            {selectedComponent.category}
                          </p>
                          <h2 className="font-display text-lg font-semibold text-[#F5F5F2] mt-0.5">
                            {selectedComponent.name}
                          </h2>
                          {language !== 'en' &&
                            language !== 'auto' &&
                            selectedComponent.localizedNames?.[language] && (
                              <p className="text-sm text-[#9CA3AF] mt-0.5">
                                {selectedComponent.localizedNames[language]}
                              </p>
                            )}
                        </div>
                        <EvidenceBadge type={selectedComponent.evidence} compact />
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateViewer({
                              isolatedComponentId:
                                viewerState.isolatedComponentId === selectedComponent.id
                                  ? null
                                  : selectedComponent.id,
                            })
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            viewerState.isolatedComponentId === selectedComponent.id
                              ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                              : 'border-white/12 text-[#F5F5F2] hover:bg-white/5'
                          }`}
                        >
                          {viewerState.isolatedComponentId === selectedComponent.id ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Focus className="w-3.5 h-3.5" />
                          )}
                          {viewerState.isolatedComponentId === selectedComponent.id
                            ? 'Show All'
                            : 'Isolate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateViewer({ cameraFocusTarget: null });
                            window.setTimeout(() => {
                              onUpdateViewer({ cameraFocusTarget: selectedComponent.id });
                            }, 20);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/12 text-[#F5F5F2] hover:bg-white/5"
                        >
                          <Crosshair className="w-3.5 h-3.5 text-[#22D3EE]" />
                          Zoom to Part
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-[#9CA3AF]">Explanation ({depth})</p>
                        <p className="text-sm text-[#F5F5F2] leading-relaxed">
                          {selectedComponent.explanations[depth]}
                        </p>
                      </div>

                      <div className="space-y-1.5 pt-3 border-t border-white/[0.08]">
                        <p className="text-xs font-medium text-[#9CA3AF]">Working principle</p>
                        <p className="text-xs text-[#F5F5F2]/90 leading-relaxed">
                          {selectedComponent.workingPrinciple}
                        </p>
                      </div>

                      {selectedComponent.connectionLabels.length > 0 && (
                        <div className="space-y-2 pt-3 border-t border-white/[0.08]">
                          <p className="text-xs font-medium text-[#9CA3AF]">Connected assemblies</p>
                          <ul className="space-y-1.5">
                            {selectedComponent.connectionLabels.map((lbl, idx) => {
                              const targetId = selectedComponent.connections[idx];
                              return (
                                <li key={lbl}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      targetId &&
                                      onUpdateViewer({
                                        selectedComponentId: targetId,
                                        cameraFocusTarget: targetId,
                                      })
                                    }
                                    className="text-xs text-[#22D3EE] hover:underline underline-offset-4 text-left"
                                  >
                                    {lbl}
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}

                      {selectedComponent.safetyNote && (
                        <div className="rounded-lg bg-amber-500/10 border border-amber-400/25 p-3 flex items-start gap-2.5">
                          <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                          <p className="text-xs text-amber-100 leading-relaxed">
                            {selectedComponent.safetyNote}
                          </p>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateViewer({
                            selectedComponentId: null,
                            isolatedComponentId: null,
                          })
                        }
                        className="text-xs text-[#9CA3AF] hover:text-[#F5F5F2] underline underline-offset-4"
                      >
                        Back to all components
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-[#9CA3AF] leading-relaxed">
                        {activeModel.summary}{' '}
                        <span className="text-[#22D3EE]">Illustrative</span> procedural reference geometry — actual internal layouts vary by manufacturer and revision.
                      </p>
                      <div className="divide-y divide-white/[0.06]">
                        {activeModel.components.map((comp) => (
                          <button
                            key={comp.id}
                            type="button"
                            onClick={() =>
                              onUpdateViewer({
                                selectedComponentId: comp.id,
                                cameraFocusTarget: comp.id,
                                exploded: Math.max(viewerState.exploded, 0.75),
                              })
                            }
                            className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] px-1 rounded transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-[#F5F5F2] truncate">
                                {comp.name}
                              </p>
                              <p className="text-xs text-[#9CA3AF] truncate mt-0.5">{comp.role}</p>
                            </div>
                            <span className="text-[11px] text-[#22D3EE] shrink-0">Inspect</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {panelTab === 'guide' && activeModel.trainingGuide && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-[#9CA3AF]">
                    <BookOpen className="w-4 h-4 text-[#22D3EE]" />
                    <span className="tabular-nums">
                      {training.completedStepIds.length} / {activeModel.trainingGuide.length} complete
                    </span>
                  </div>
                  {activeModel.trainingGuide.map((step, idx) => {
                    const done = training.completedStepIds.includes(step.id);
                    return (
                      <div
                        key={step.id}
                        className="rounded-xl bg-[#0B0D0F] border border-white/[0.08] p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateViewer({
                                selectedComponentId: step.componentId,
                                cameraFocusTarget: step.componentId,
                                exploded: idx === 0 ? 0.35 : 0.9,
                              })
                            }
                            className="text-left"
                          >
                            <p className="text-[11px] font-mono text-[#22D3EE]">0{idx + 1}. Focus</p>
                            <h3 className="text-sm font-semibold text-[#F5F5F2] mt-0.5">
                              {step.title}
                            </h3>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCheckpoint(step.id, idx)}
                            aria-label={done ? 'Mark incomplete' : 'Mark complete'}
                            className={`p-1.5 rounded-lg ${
                              done ? 'text-emerald-300 bg-emerald-500/12' : 'text-[#9CA3AF]'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                        </div>
                        <p className="text-xs text-[#9CA3AF] leading-relaxed">{step.instruction}</p>
                      </div>
                    );
                  })}
                </div>
              )}

              {panelTab === 'notes' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddAnnotation} className="space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="Add inspection observation…"
                        className="flex-1 px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-xs text-[#F5F5F2] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#22D3EE]"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </div>
                  </form>
                  <div className="divide-y divide-white/[0.06]">
                    {compAnnotations.map((ann) => (
                      <div key={ann.id} className="py-3 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
                          <span>{ann.authorName}</span>
                          <EvidenceBadge type={ann.evidence} compact />
                        </div>
                        <p className="text-xs text-[#F5F5F2]">{ann.note}</p>
                      </div>
                    ))}
                    {compAnnotations.length === 0 && (
                      <p className="text-xs text-[#9CA3AF] py-4">No notes recorded yet.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-medium text-[#F5F5F2]">Component Inspector</p>
            <p className="text-xs text-[#9CA3AF] mt-1.5 leading-relaxed">
              Select a supported object model to inspect its internal parts, working principles, and connections.
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
