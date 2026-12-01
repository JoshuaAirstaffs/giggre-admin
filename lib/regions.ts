// Regions for the Bulk Open Gigs download filter: the Philippine regions
// (by province, incl. the 2024 Negros Island Region) and the four US Census
// regions (by state). A gig's province / state is its `place.state`.

const PH_REGIONS: [string, string[]][] = [
  ["NCR (Metro Manila)", ["Metro Manila", "Kalakhang Maynila", "National Capital Region", "NCR"]],
  ["CAR (Cordillera)", ["Abra", "Apayao", "Benguet", "Ifugao", "Kalinga", "Mountain Province", "Mt. Province"]],
  ["Ilocos Region", ["Ilocos Norte", "Ilocos Sur", "La Union", "Pangasinan"]],
  ["Cagayan Valley", ["Batanes", "Cagayan", "Isabela", "Nueva Vizcaya", "Quirino"]],
  ["Central Luzon", ["Aurora", "Bataan", "Bulacan", "Nueva Ecija", "Pampanga", "Tarlac", "Zambales"]],
  ["CALABARZON", ["Batangas", "Cavite", "Laguna", "Quezon", "Rizal"]],
  ["MIMAROPA", ["Marinduque", "Occidental Mindoro", "Oriental Mindoro", "Palawan", "Romblon"]],
  ["Bicol Region", ["Albay", "Camarines Norte", "Camarines Sur", "Catanduanes", "Masbate", "Sorsogon"]],
  ["Western Visayas", ["Aklan", "Antique", "Capiz", "Guimaras", "Iloilo"]],
  ["Negros Island Region", ["Negros Occidental", "Negros Oriental", "Siquijor"]],
  ["Central Visayas", ["Bohol", "Cebu"]],
  ["Eastern Visayas", ["Biliran", "Eastern Samar", "Leyte", "Northern Samar", "Samar", "Western Samar", "Southern Leyte"]],
  ["Zamboanga Peninsula", ["Zamboanga del Norte", "Zamboanga del Sur", "Zamboanga Sibugay"]],
  ["Northern Mindanao", ["Bukidnon", "Camiguin", "Lanao del Norte", "Misamis Occidental", "Misamis Oriental"]],
  ["Davao Region", ["Davao de Oro", "Compostela Valley", "Davao del Norte", "Davao del Sur", "Davao Occidental", "Davao Oriental"]],
  ["SOCCSKSARGEN", ["Cotabato", "North Cotabato", "Sarangani", "South Cotabato", "Sultan Kudarat"]],
  ["Caraga", ["Agusan del Norte", "Agusan del Sur", "Dinagat Islands", "Surigao del Norte", "Surigao del Sur"]],
  ["BARMM", ["Basilan", "Lanao del Sur", "Maguindanao", "Maguindanao del Norte", "Maguindanao del Sur", "Sulu", "Tawi-Tawi"]],
];

const US_REGIONS: [string, string[]][] = [
  ["Northeast", ["Connecticut", "Maine", "Massachusetts", "New Hampshire", "Rhode Island", "Vermont", "New Jersey", "New York", "Pennsylvania"]],
  ["Midwest", ["Illinois", "Indiana", "Michigan", "Ohio", "Wisconsin", "Iowa", "Kansas", "Minnesota", "Missouri", "Nebraska", "North Dakota", "South Dakota"]],
  ["South", ["Delaware", "District of Columbia", "Washington, D.C.", "Florida", "Georgia", "Maryland", "North Carolina", "South Carolina", "Virginia",
    "West Virginia", "Alabama", "Kentucky", "Mississippi", "Tennessee", "Arkansas", "Louisiana", "Oklahoma", "Texas"]],
  ["West", ["Arizona", "Colorado", "Idaho", "Montana", "Nevada", "New Mexico", "Utah", "Wyoming", "Alaska", "California", "Hawaii", "Oregon", "Washington"]],
];

// Google sometimes answers in Filipino ("Lalawigan ng Cebu") or with "Province of".
const norm = (s: string) => s.toLowerCase().replace(/^(province of|lalawigan ng)\s+|\s+province$/g, "").replace(/[^a-z]/g, "");

const LOOKUP: Record<string, Map<string, string>> = {
  PH: new Map(PH_REGIONS.flatMap(([r, ps]) => ps.map((p) => [norm(p), r] as const))),
  US: new Map(US_REGIONS.flatMap(([r, ss]) => ss.map((s) => [norm(s), r] as const))),
};

/** Display order of each country's regions. */
export const REGION_ORDER: Record<string, string[]> = { PH: PH_REGIONS.map((r) => r[0]), US: US_REGIONS.map((r) => r[0]) };

/** "PH|Central Visayas" for an area key "PH|Cebu", or "" when unknown. */
export function regionKeyOf(areaKey: string): string {
  const [cc, state] = areaKey.split("|");
  const r = cc && state ? LOOKUP[cc]?.get(norm(state)) : undefined;
  return r ? `${cc}|${r}` : "";
}
