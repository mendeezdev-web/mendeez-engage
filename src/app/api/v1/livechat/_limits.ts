// Rate limits of the public live-chat endpoints, taken from the other public site endpoints (per IP and minute):
//   writes (a visitor sending a message): the strictest write limit = POST /v1/forms/submit (30). Per visitor additionally LIVECHAT_VISITOR_PER_MIN.
//   reads (config, 5-second polling):    the strictest read limit  = GET /v1/popups, POST /v1/popup-events (300).
export const LIVECHAT_WRITE_PER_MIN = 30
export const LIVECHAT_READ_PER_MIN = 300
export const LIVECHAT_VISITOR_PER_MIN = 20
