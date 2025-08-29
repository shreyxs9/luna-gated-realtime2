import { create } from 'zustand'

type Row = { id: string; role: 'user'|'ai'; text: string; t: number }
type State = {
  transcripts: Row[]
  addTranscript: (row: Row & { append?: boolean }) => void
  clearTranscripts: () => void
}

export const useSessionStore = create<State>((set) => ({
  transcripts: [],
  addTranscript: (row) => set((s) => {
    if (row.append) {
      const copy = s.transcripts.slice()
      for (let i = copy.length - 1; i >= 0; i--) {
        if (copy[i].role === 'ai') {
          copy[i] = { ...copy[i], text: copy[i].text + row.text }
          return { transcripts: copy }
        }
      }
      const { append, ...r } = row
      return { transcripts: [...copy, r] }
    } else {
      const { append, ...r } = row
      return { transcripts: [...s.transcripts, r] }
    }
  }),
  clearTranscripts: () => set({ transcripts: [] })
}))