/** The one messaging rate card (PKR per message). Campaign estimates, campaign reports, Dashboard and Channel Report all read it. */
export const MESSAGE_COST = {
  smsPart: 1.8,
  whatsappMarketing: 5.2,
  whatsappUtility: 2.1,
  email: 0.12,
  push: 0,
  popup: 0,
}

/** Default sending rules. Settings > Sending rules starts from these, and the campaign wizard and report read the same values. */
export const RULE_DEFAULTS = { capPerWeek: 3, capPerDay: 1, quietFrom: '10 pm', quietTo: '9 am', approvalThreshold: 20_000 }
