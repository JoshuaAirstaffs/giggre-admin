// Where generated gigs can go (Bulk Open Gigs → Generate gigs): a province of
// the Philippines or a state of the US. Gigs are spread over random real
// street addresses inside the chosen area (see api/admin/bulk-gigs/places).

export type GenCountry = "PH" | "US";

export const GEN_COUNTRIES: Record<GenCountry, string> = { PH: "Philippines", US: "United States" };
/** What an area is called in each country. */
export const AREA_WORD: Record<GenCountry, string> = { PH: "Province", US: "State" };

/** Provinces (plus Metro Manila), and other names Google may use for them. */
const PH: [string, ...string[]][] = [
  ["Metro Manila", "Kalakhang Maynila", "National Capital Region", "NCR"],
  ["Abra"], ["Agusan del Norte"], ["Agusan del Sur"], ["Aklan"], ["Albay"], ["Antique"], ["Apayao"], ["Aurora"],
  ["Basilan"], ["Bataan"], ["Batanes"], ["Batangas"], ["Benguet"], ["Biliran"], ["Bohol"], ["Bukidnon"], ["Bulacan"],
  ["Cagayan"], ["Camarines Norte"], ["Camarines Sur"], ["Camiguin"], ["Capiz"], ["Catanduanes"], ["Cavite"], ["Cebu"],
  ["Cotabato", "North Cotabato"], ["Davao de Oro", "Compostela Valley"], ["Davao del Norte"], ["Davao del Sur"],
  ["Davao Occidental"], ["Davao Oriental"], ["Dinagat Islands"], ["Eastern Samar"], ["Guimaras"], ["Ifugao"],
  ["Ilocos Norte"], ["Ilocos Sur"], ["Iloilo"], ["Isabela"], ["Kalinga"], ["La Union"], ["Laguna"], ["Lanao del Norte"],
  ["Lanao del Sur"], ["Leyte"], ["Maguindanao del Norte", "Maguindanao"], ["Maguindanao del Sur", "Maguindanao"],
  ["Marinduque"], ["Masbate"], ["Misamis Occidental"], ["Misamis Oriental"], ["Mountain Province", "Mt. Province"],
  ["Negros Occidental"], ["Negros Oriental"], ["Northern Samar"], ["Nueva Ecija"], ["Nueva Vizcaya"],
  ["Occidental Mindoro"], ["Oriental Mindoro"], ["Palawan"], ["Pampanga"], ["Pangasinan"], ["Quezon"], ["Quirino"],
  ["Rizal"], ["Romblon"], ["Samar", "Western Samar"], ["Sarangani"], ["Siquijor"], ["Sorsogon"], ["South Cotabato"],
  ["Southern Leyte"], ["Sultan Kudarat"], ["Sulu"], ["Surigao del Norte"], ["Surigao del Sur"], ["Tarlac"],
  ["Tawi-Tawi"], ["Zambales"], ["Zamboanga del Norte"], ["Zamboanga del Sur"], ["Zamboanga Sibugay"],
];

const US: [string, ...string[]][] = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "District of Columbia",
  "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine",
  "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada",
  "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon",
  "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia",
  "Washington", "West Virginia", "Wisconsin", "Wyoming",
].map((s) => (s === "District of Columbia" ? [s, "Washington, D.C.", "DC"] : [s]) as [string, ...string[]]);

const LISTS: Record<GenCountry, [string, ...string[]][]> = { PH, US };

/** The areas of a country, in display order (Metro Manila first, then A–Z). */
export const areasOf = (c: GenCountry): string[] => LISTS[c].map((a) => a[0]);

// Google sometimes answers in Filipino ("Lalawigan ng Cebu" = Province of Cebu).
const norm = (s: string) => s.toLowerCase().replace(/^(province of|lalawigan ng)\s+|\s+province$/g, "").replace(/[^a-z]/g, "");

/**
 * Whether a looked-up place (`place` from the places route: region = state /
 * PH region, province = PH province) lies in the area. `learned` is the
 * name Google itself gave the area when it was looked up.
 */
export function placeInArea(place: Record<string, string>, country: GenCountry, area: string, learned?: string): boolean {
  if (place.countryCode && place.countryCode !== country) return false;
  const names = new Set([...(LISTS[country].find((a) => a[0] === area) ?? [area]), ...(learned ? [learned] : [])].map(norm));
  const parts = country === "US" ? [place.region] : [place.province, place.region];
  return parts.some((p) => !!p && names.has(norm(p)));
}
