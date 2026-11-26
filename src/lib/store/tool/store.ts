import { GridStack } from 'gridstack'
import { createStore } from 'zustand/vanilla'

export type Tool = {
  id: string,
    icon_tool?: string,
    name_tool: string,
    link_tool?: string,
    position: {
      x: number,
      y: number,
    }
  }

export type ToolState = {
  tools?:Tool[],
  toolOffsetsById: Map<string, {offset : number, indexed : boolean}>,
  note?: {
    noteContent?: string,
    isNote?: boolean,
 }
 pack?: {
   packName?: string,
   packList?: string[],
 }
 gridStack?: React.RefObject<GridStack | null>,
}

export type ToolActions = {
  addTools: (tools : ToolState['tools'], callback?: () => void) => void
  setToolOffsets: (offsets: Map<string, {offset : number, indexed : boolean}>) => void
  setToolOffset: (id: string, offset: number) => void
  setToolIndexing: (id: string[], isIndexed: boolean) => void
  updatePack: (pack: ToolState['pack']) => void
  updateNote: (note: ToolState['note']) => void
  updateGridRef: (gridRef: ToolState['gridStack']) => void
}

export type ToolStore = ToolState & ToolActions

export const defaultInitState: ToolState = {
  toolOffsetsById: new Map(),
}

export const createToolStore = (initState: ToolState = defaultInitState) => {
  return createStore<ToolStore>()((set) => ({
    ...initState,
    addTools: (tools, callback) => {set((state) => ({ tools: [...(state.tools ? state.tools : []), ...(tools ? tools : [])] })); if (callback) callback();},
    setToolOffsets: (toolOffsetsById) => set(() => ({ toolOffsetsById: new Map(toolOffsetsById) })),
    setToolOffset: (id, offsetValue) => set((state) => {
      const next = new Map<string, {offset : number, indexed : boolean}>(state.toolOffsetsById);
      const prevIndexing = state.toolOffsetsById.get(id)?.indexed ?? false
      if (!id) return {}
      const offset = Number.isFinite(offsetValue) ? offsetValue : 0
      const indexed = next.get(id)?.indexed ?? false
      
      next.set(id, {offset, indexed})
      return { toolOffsetsById : next };
    }),
    setToolIndexing: (toolIds) => set((state) => {
      const toolOffsetsById = new Map<string, {offset : number, indexed : boolean}>();
      const toolIdsSet = new Set(toolIds)
      for (const [toolId, toolValues] of state.toolOffsetsById) {
        toolOffsetsById.set(
          toolId,
          {...toolValues, indexed : toolIdsSet.has(toolId)}
        )
      }
      return { toolOffsetsById };
    }),
    updatePack: (pack) => set(() => ({ pack })),
    updateNote: (note) => set(() => ({ note })),
    updateGridRef: (gridStack) => set(() => ({ gridStack })),
  }))
}