import { BaseLetterMode } from '../utils/baseCallDisplay';
export interface VariantFilterState {
  draftMin: string;
  draftMax: string;
  draftList: string;
  min: number | null;
  max: number | null;
  list: number[];
}

const DEFAULT_FILTER: VariantFilterState = {
  draftMin: '',
  draftMax: '',
  draftList: '',
  min: null,
  max: null,
  list: [],
};

import { create } from 'zustand';
import { DisplaySettings } from '../types/sanger';

export type ActiveTab =
  | 'chromatogram'
  | 'sites'
  | 'heatmap'
  | 'samples'
  | 'setting';

export type WorkspaceView = 'home' | 'analysis';

interface DisplayState extends DisplaySettings {
  setLetterMode: (mode: 'off' | 'major' | 'mirror') => void;
  workspaceView: WorkspaceView;
  workspacePanelOpen: boolean;
  activeTab: ActiveTab;

  setWorkspaceView: (view: WorkspaceView) => void;
  setWorkspacePanelOpen: (open: boolean) => void;
  toggleWorkspacePanel: () => void;
  setActiveTab: (tab: ActiveTab) => void;
  setViewport: (center: number, span?: number) => void;
  panBy: (deltaBases: number, minCoord: number, maxCoord: number) => void;
  zoomBy: (factor: number) => void;
  updateDisplay: (partial: Partial<DisplaySettings>) => void;
}

export const useDisplayStore = create<DisplayState>((set) => ({
  workspaceView: 'home',
  workspacePanelOpen: false,
  activeTab: 'samples',
  center: 50,
  span: 35,

  // Chromatogram defaults (matching R defaults)
  showLetters: true,
  letterMode: 'major',
  targetBaseWidthPx: 18,
  showVar: true,
  trackPx: 55,
  gain: 1,
  scale: 'each',
  lwd: 1.5,
  gap: 0.5,
  labelPt: 10,
  basePt: 10,

  // Site Panels defaults
  stLetters: true,
  stLetterMode: 'major',
  stScale: 'cell',
  stFlank: 1,
  stPx: 55,
  stW: 65,
  stMax: 12,
  stLabelPt: 10,
  stBasePt: 10,
  stLwd: 1.5,
  stGap: 0.5,
  fltSt: { min: null, max: null, list: '' },

  // Heatmap defaults
  mxType: 'maf',
  mafCols: 'variants',
  diffOnly: false,
  spFilter: { ...DEFAULT_FILTER },
  hmFilter: { ...DEFAULT_FILTER },
  hmPx: 28,
  cellPt: 10,
  hmLabelPt: 10,
  fltHm: { min: null, max: null, list: '' },

  showAnnot: true,

  setWorkspaceView: (workspaceView) => set({ workspaceView }),
  setWorkspacePanelOpen: (workspacePanelOpen) => set({ workspacePanelOpen }),
  toggleWorkspacePanel: () => set((s) => ({ workspacePanelOpen: !s.workspacePanelOpen })),
  setActiveTab: (activeTab) => set({ activeTab }),
  setLetterMode: (letterMode) => set({ letterMode }),
  setViewport: (center, span) =>
    set((s) => ({
      center: Math.round(center),
      span: span !== undefined ? Math.max(11, Math.min(1000, Math.round(span))) : s.span,
    })),
  panBy: (deltaBases, minCoord, maxCoord) =>
    set((s) => ({
      center: Math.max(minCoord, Math.min(maxCoord, Math.round(s.center + deltaBases))),
    })),
  zoomBy: (factor) =>
    set((s) => ({
      span: Math.max(11, Math.min(1000, Math.round(s.span * factor))),
    })),
  updateDisplay: (partial) => set((s) => ({ ...s, ...partial })),
}));
