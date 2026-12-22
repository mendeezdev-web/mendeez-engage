import type { LibraryTemplate } from './types'

/* The template library as the builder last loaded it (set by useJourneyOptions in store.ts).
 * graph.ts reads it for block summaries and the "WhatsApp needs an approved template" check; it is plain data, so it works in tests. */

let templates: LibraryTemplate[] = []
let loaded = false

export function setLibraryTemplates(list: LibraryTemplate[]) { templates = list; loaded = true }
export const getLibraryTemplate = (id: string | undefined): LibraryTemplate | undefined => (id ? templates.find((t) => t.id === id) : undefined)
export const libraryLoaded = () => loaded
export const libraryTemplates = (): LibraryTemplate[] => templates
