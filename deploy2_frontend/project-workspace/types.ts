export type WorkspaceMode = 'list' | 'drawing';
export type MobileSheet = 'none' | 'hierarchy' | 'filter' | 'details';

export type RegionShape =
    | { id: string; kind: 'rect' | 'circle'; x1: number; y1: number; x2: number; y2: number }
    | { id: string; kind: 'lasso'; points: { x: number; y: number }[] };
