/** Features switched on per person (owner's choice). Road to 705: Siddhi only (23 Dec 2026). */
const FEATURES: Record<string, string[]> = { road705: ['Siddhi'] };
export const hasFeature = (feature: string, person: string) => (FEATURES[feature] || []).includes(person);
