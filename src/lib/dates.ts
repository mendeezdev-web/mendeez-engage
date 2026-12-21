/** "Today" for date math: local midnight as a UTC day. */
const now = new Date()
export const TODAY = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
export const TODAY_ISO = new Date(TODAY).toISOString().slice(0, 10)
