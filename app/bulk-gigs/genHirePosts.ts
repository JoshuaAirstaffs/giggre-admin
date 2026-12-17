// Post to Hire posts made up for the map: a name that fits the area's
// country (PH or US), a short "I'm available" message, and up to 3 skills
// from the skills library (the same names the app's Toolchest uses, so the
// hosts' skill filter finds them). Every message passes the app's limits
// (hireRules.ts): 20–500 characters and no contact details.

import { usableSkills } from "@/lib/genGigs";
import { HIRE, hireContactIn } from "./hireRules";

export type HireCountry = "PH" | "US";

export interface GenHirePost {
  id: string;
  name: string;
  message: string;
  skills: string[];
  /** The kind of work (genGigs kind key), for grouping. */
  kind: string;
  lat: number;
  lng: number;
  /** The account behind the post: gets the hosts' offers and messages. */
  workerId: string;
  workerLabel: string;
}

const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];
const chance = (p: number) => Math.random() < p;

// ── Names ────────────────────────────────────────────────────────────────────

const PH_FIRST = [
  "Mark Anthony", "John Paul", "John Mark", "Jerome", "Christian", "Jayson", "Rommel", "Arnel", "Ronald", "Joel", "Rodel", "Ramil", "Jun", "Jomar", "Kevin",
  "Carlo", "Paolo", "Miguel", "Rafael", "Angelo", "Nathaniel", "Joshua", "Ian", "Bryan", "Jericho", "Ariel", "Romeo", "Ernesto", "Dennis", "Noel",
  "Marvin", "Reynaldo", "Edgardo", "Allan", "Jeffrey", "Michael", "Renz", "Kyle", "Jhon Lloyd", "Mc Kenneth", "Vince", "Gerald", "Lester", "Darwin", "Elmer",
  "Mary Joy", "Mary Grace", "Maria Cristina", "Jhoanna", "Kristine", "Rowena", "Marites", "Lorna", "Jennifer", "Rachelle", "Angelica", "Camille", "Princess", "Shiela", "Jocelyn",
  "Lovely", "Mae", "Grace", "Rhea", "Aileen", "Charmaine", "Rosalie", "Lea", "Jasmine", "Mylene", "Arlene", "Liza", "Cherry", "Divina", "Analyn",
  "Kimberly", "Nicole", "Patricia", "Joanna Marie", "Ma. Theresa", "Elena", "Ligaya", "Teresita", "Gemma", "Marjorie", "Hazel", "April", "Joy", "Sarah Mae", "Bea",
];
const PH_LAST = [
  "Dela Cruz", "Reyes", "Santos", "Bautista", "Garcia", "Mendoza", "Ramos", "Aquino", "Castillo", "Villanueva", "Flores", "Gonzales", "Torres", "Rivera", "Navarro",
  "Del Rosario", "Lopez", "Domingo", "Cruz", "Pascual", "Mercado", "Salazar", "Aguilar", "Manalo", "Soriano", "Fernandez", "Tolentino", "Valdez", "Gutierrez", "Ramirez",
  "De Guzman", "De Leon", "Dizon", "Panganiban", "Macaraeg", "Magbanua", "Mangubat", "Dimaculangan", "Pangilinan", "Lacson", "Ocampo", "Sison", "Tan", "Lim", "Sy",
  "Javier", "Morales", "Perez", "Marquez", "Santiago", "Robles", "Galang", "Bernardo", "Cabrera", "Estrada", "Hernandez", "Ilagan", "Lagman", "Malabanan", "Nepomuceno",
  "Padilla", "Quiambao", "Sarmiento", "Tiongson", "Umali", "Vergara", "Yap", "Zamora", "Alcantara", "Buenaventura", "Cajucom", "Dalisay", "Evangelista", "Fajardo", "Gatdula",
];
const US_FIRST = [
  "James", "Michael", "David", "Chris", "Daniel", "Matthew", "Tyler", "Brandon", "Justin", "Kevin", "Jason", "Ryan", "Eric", "Nathan", "Kyle",
  "Marcus", "Andre", "Darnell", "Luis", "Carlos", "Jose", "Miguel", "Diego", "Anthony", "Jordan", "Austin", "Cody", "Travis", "Derek", "Sean",
  "Ethan", "Logan", "Noah", "Caleb", "Owen", "Isaiah", "Malik", "Trevor", "Zach", "Brian", "Greg", "Scott", "Troy", "Dustin", "Cole",
  "Jessica", "Ashley", "Emily", "Sarah", "Megan", "Amanda", "Brittany", "Samantha", "Lauren", "Rachel", "Stephanie", "Nicole", "Kayla", "Hannah", "Taylor",
  "Maria", "Ana", "Sofia", "Gabriela", "Jasmine", "Aaliyah", "Destiny", "Brianna", "Alexis", "Morgan", "Chloe", "Olivia", "Emma", "Madison", "Abigail",
  "Rebecca", "Heather", "Crystal", "Tiffany", "Kimberly", "Monica", "Vanessa", "Erica", "Courtney", "Danielle",
];
const US_LAST = [
  "Smith", "Johnson", "Williams", "Brown", "Jones", "Miller", "Davis", "Wilson", "Anderson", "Taylor", "Thomas", "Moore", "Martin", "Jackson", "Thompson",
  "White", "Harris", "Clark", "Lewis", "Robinson", "Walker", "Young", "Allen", "King", "Wright", "Scott", "Hill", "Green", "Adams", "Baker",
  "Nelson", "Carter", "Mitchell", "Roberts", "Turner", "Phillips", "Campbell", "Parker", "Evans", "Edwards", "Collins", "Stewart", "Morris", "Murphy", "Cook",
  "Rogers", "Morgan", "Cooper", "Peterson", "Reed", "Bailey", "Bell", "Howard", "Ward", "Cox", "Brooks", "Bennett", "Wood", "Hughes", "Price",
  "Garcia", "Martinez", "Rodriguez", "Hernandez", "Lopez", "Gonzalez", "Perez", "Sanchez", "Ramirez", "Torres", "Rivera", "Ortiz", "Cruz", "Reyes", "Morales",
  "Nguyen", "Kim", "Patel", "Chen", "Washington", "Coleman", "Jenkins", "Foster", "Simmons", "Hayes", "Sullivan", "Russell", "Griffin", "Ortega", "Fisher",
];

/** A made-up name for the country, not in `taken` (lower case); adds it there. */
export function fakeName(country: HireCountry, taken: Set<string>): string {
  const [first, last] = country === "PH" ? [PH_FIRST, PH_LAST] : [US_FIRST, US_LAST];
  for (let i = 0; i < 200; i++) {
    let name = `${pick(first)} ${pick(last)}`;
    // Some show a middle initial or a short last name, like real profiles.
    if (chance(0.15)) name = `${name.split(" ").slice(0, -1).join(" ")} ${String.fromCharCode(65 + Math.floor(Math.random() * 26))}. ${name.split(" ").pop()}`;
    else if (chance(0.12)) name = `${name.split(" ").slice(0, -1).join(" ")} ${name.split(" ").pop()![0]}.`;
    if (!taken.has(name.toLowerCase())) { taken.add(name.toLowerCase()); return name; }
  }
  const name = `${pick(first)} ${pick(last)} ${taken.size + 1}`;
  taken.add(name.toLowerCase());
  return name;
}

// ── Messages ─────────────────────────────────────────────────────────────────

/** What the worker does, by genGigs kind: [English, Taglish]. */
const DOES: Record<string, [string[], string[]]> = {
  cleaning: [["I do house cleaning, laundry and general chores.", "I can deep clean homes, condos and small offices.", "Housekeeping and cleaning, done neat and on time."],
    ["Marunong po ako sa general cleaning, laba at plantsa.", "Pwede po ako sa deep cleaning ng bahay, condo o maliit na office.", "Maayos po ako maglinis at mag-ayos ng bahay."]],
  moving: [["I can help you move: packing, lifting and loading.", "Strong and careful with furniture and heavy boxes.", "Moving help, hauling and loading or unloading trucks."],
    ["Pwede po ako tumulong sa paglipat ng bahay, magbuhat at mag-load.", "Malakas po ako magbuhat at maingat sa mga gamit.", "Tulong sa paglipat, pagbuhat at pag-ayos ng gamit."]],
  delivery: [["I run errands and do deliveries around the area.", "Grocery runs, parcel pickups and same-day deliveries.", "I have my own motorbike for deliveries and errands."],
    ["Pwede po ako sa errands, delivery at pamamalengke.", "May sarili po akong motor para sa delivery at pickup.", "Pwede po ako mag-grocery, magbayad ng bills at mag-pickup ng parcel."]],
  electrical: [["I do electrical repairs, wiring and appliance fixes.", "Aircon cleaning, outlets, lights and small electrical jobs.", "Licensed-trained in wiring and appliance repair."],
    ["Marunong po ako sa electrical, wiring at pag-ayos ng appliances.", "Pwede po ako sa aircon cleaning, ilaw at saksakan.", "Gumagawa po ako ng maliliit na electrical repair sa bahay."]],
  plumbing: [["I fix leaks, clogged drains, faucets and toilets.", "Plumbing repairs and installs for homes and shops.", "Pipes, sinks and water heaters, I can fix them."],
    ["Marunong po ako sa tubero: tagas, barado at gripo.", "Pwede po ako sa pag-ayos ng lababo, inidoro at tubo.", "Gumagawa po ako ng plumbing repair sa bahay at tindahan."]],
  garden: [["Lawn mowing, yard cleanup and garden care.", "I trim hedges, plant, weed and keep yards tidy.", "Yard work and pressure washing, inside or outside."],
    ["Pwede po ako sa paglilinis ng bakuran at pag-aalaga ng halaman.", "Marunong po ako magtabas ng damo at mag-trim ng halaman.", "Gardening at yard work po ang kaya ko."]],
  carpentry: [["Handyman work: carpentry, repairs and furniture assembly.", "I fix doors, cabinets, shelves and small woodwork.", "Furniture assembly and small home repairs."],
    ["Karpintero po ako, pwede sa repair at pag-assemble ng furniture.", "Marunong po ako mag-ayos ng pinto, cabinet at estante.", "Handyman po ako para sa maliliit na repair sa bahay."]],
  painting: [["Interior and exterior painting, clean and careful.", "I paint walls, gates, fences and rooms.", "Painting jobs big or small, with neat edges."],
    ["Pintor po ako, loob at labas ng bahay.", "Pwede po ako magpintura ng pader, gate at kwarto.", "Malinis at maayos po ako magpintura."]],
  driving: [["Experienced driver, also car wash and detailing.", "I can drive for errands, trips or deliveries.", "Car washing, detailing and driving jobs."],
    ["Driver po ako, pwede rin sa car wash at detailing.", "Pwede po ako mag-drive para sa errands o biyahe.", "Marunong po ako mag-car wash at detailing."]],
  food: [["Home cooking, meal prep and small catering.", "I cook, bake and help in the kitchen for events.", "Meal prep for families, parties and offices."],
    ["Marunong po ako magluto, mag-bake at mag-meal prep.", "Pwede po ako sa catering at tulong sa kusina para sa handaan.", "Nagluluto po ako ng ulam para sa pamilya o party."]],
  admin: [["Data entry, admin tasks and bookkeeping.", "I help with paperwork, encoding and office tasks.", "Virtual assistant: email, scheduling and data entry."],
    ["Pwede po ako sa data entry, encoding at admin work.", "Marunong po ako sa bookkeeping at office tasks.", "Virtual assistant po ako, pwede sa scheduling at encoding."]],
  tech: [["I build websites and apps and test software.", "Web development, bug fixes and app testing.", "I can help with your website, app or software project."],
    ["Gumagawa po ako ng website at app, pwede rin sa testing.", "Web developer po ako, pwede sa maliliit na project.", "Pwede po ako sa pag-ayos ng website o app ninyo."]],
  design: [["Graphic design, video editing and social media content.", "I design posters, logos and posts for small businesses.", "Photo and video editing, quick and clean."],
    ["Pwede po ako sa graphic design, video edit at social media posts.", "Gumagawa po ako ng logo, poster at content.", "Marunong po ako mag-edit ng photo at video."]],
  care: [["Babysitting and elderly care, patient and kind.", "I can look after kids or older family members.", "Caregiver with a lot of patience and care."],
    ["Pwede po ako mag-alaga ng bata o matanda.", "Caregiver po ako, mapagpasensya at maalaga.", "Marunong po ako mag-babysit at mag-alaga ng lolo o lola."]],
  pets: [["Dog walking, pet sitting and grooming.", "I take care of dogs and cats while you are away.", "Pet care: walks, feeding and baths."],
    ["Pwede po ako mag-alaga at magpaligo ng aso at pusa.", "Pet sitting at dog walking po.", "Mahilig po ako sa hayop, pwede sa pet care."]],
  tutoring: [["Tutor for kids: reading, math and homework help.", "I teach lessons and help students catch up.", "Tutoring and coaching, in person nearby."],
    ["Tutor po ako para sa mga bata: reading, math at assignment.", "Pwede po ako magturo at tumulong sa homework.", "Nagtuturo po ako, pwede home tutoring."]],
  events: [["Event setup, ushering and party help.", "I help set up and clean up after events.", "Extra hands for parties, events and weddings."],
    ["Pwede po ako sa event setup, usher at tulong sa party.", "Tumutulong po ako mag-ayos at maglinis sa events.", "Pwede po ako sa handaan, kasal at party."]],
  beauty: [["Haircut, makeup and nails, home service.", "I do hair and makeup for events and everyday.", "Massage, hair and beauty services at home."],
    ["Home service po: gupit, makeup at nails.", "Pwede po ako sa hair at makeup para sa events.", "Marunong po ako sa massage at beauty services."]],
};

const EN = {
  greet: ["Hi!", "Hello!", "Good day!", "Hi there.", "Hello everyone!"],
  exp: ["I have {n} years of experience.", "Been doing this for {n} years.", "Reliable and always on time.", "Careful and neat with my work.", "Good reviews from past clients."],
  avail: ["Available on weekdays.", "Available weekends and evenings.", "Free most days this week.", "I can start right away.", "Available for same-day jobs nearby.", "Open for short or full-day jobs."],
  close: ["Send me an offer!", "Message me here in the app.", "Happy to help, just send an offer.", "Looking forward to working with you.", "Thank you!"],
};
const TL = {
  greet: ["Hello po!", "Hi po!", "Magandang araw po!", "Good day po!", "Hi po sa lahat!"],
  exp: ["May {n} taon na po akong karanasan.", "Masipag at on time po ako.", "Maingat at maayos po ako magtrabaho.", "Mapagkakatiwalaan po ako.", "Matagal na po ako sa ganitong trabaho."],
  avail: ["Available po ako weekdays.", "Pwede po ako kahit weekends.", "Pwede po agad magsimula.", "Available po ako ngayong linggo.", "Pwede po kahit half day o buong araw."],
  close: ["Message lang po kayo dito sa app.", "Pakisend lang po ng offer, salamat!", "Salamat po!", "Handa po akong tumulong.", "Hintayin ko po ang offer ninyo."],
};

function messageFor(kind: string, tagalog: boolean): string {
  const w = tagalog ? TL : EN;
  const does = DOES[kind]?.[tagalog ? 1 : 0] ?? DOES.cleaning[tagalog ? 1 : 0];
  const parts = [
    chance(0.7) ? pick(w.greet) : "",
    pick(does),
    chance(0.75) ? pick(w.exp).replace("{n}", String(2 + Math.floor(Math.random() * 9))) : "",
    pick(w.avail),
    chance(0.8) ? pick(w.close) : "",
  ];
  return parts.filter(Boolean).join(" ");
}

// ── Posts ────────────────────────────────────────────────────────────────────

export interface HireAccount { id: string; label: string; room: number }

/**
 * `n` posts for the accounts (each up to its `room`), at the given spots
 * (one each, in order), with names for the country not in `takenNames`.
 */
export function generateHirePosts(
  n: number,
  accounts: HireAccount[],
  skills: string[],
  spots: { lat: number; lng: number }[],
  opts: { country: HireCountry; tagalogPct: number; takenNames: string[] },
): GenHirePost[] {
  const usable = usableSkills(skills);
  if (!usable.length) throw new Error("No skill in the library matches a kind of work the generator knows.");
  const byKind = new Map<string, string[]>();
  for (const u of usable) byKind.set(u.kind.key, [...(byKind.get(u.kind.key) ?? []), u.skill]);
  const kinds = [...byKind.keys()];
  const taken = new Set(opts.takenNames.map((x) => x.toLowerCase()));
  // Accounts in turn, so the posts spread over them.
  const room = new Map(accounts.map((a) => [a.id, a.room]));
  const out: GenHirePost[] = [];
  let turn = 0;
  for (let i = 0; i < n && i < spots.length; i++) {
    let acc: HireAccount | undefined;
    for (let k = 0; k < accounts.length && !acc; k++) {
      const a = accounts[(turn + k) % accounts.length];
      if ((room.get(a.id) ?? 0) > 0) { acc = a; turn = (turn + k + 1) % accounts.length; }
    }
    if (!acc) break;
    room.set(acc.id, room.get(acc.id)! - 1);
    const kind = pick(kinds);
    const pool = [...byKind.get(kind)!].sort(() => Math.random() - 0.5);
    const mine = pool.slice(0, Math.min(HIRE.maxSkills, pool.length, 1 + Math.floor(Math.random() * 3)));
    let message = "";
    for (let t = 0; t < 20; t++) {
      message = messageFor(kind, opts.country === "PH" && Math.random() * 100 < opts.tagalogPct);
      if (message.length >= HIRE.messageMin && message.length <= HIRE.messageMax && !hireContactIn(message)) break;
    }
    out.push({
      id: `hp_${Date.now().toString(36)}_${i}`,
      name: fakeName(opts.country, taken),
      message, skills: mine, kind,
      lat: spots[i].lat, lng: spots[i].lng,
      workerId: acc.id, workerLabel: acc.label,
    });
  }
  return out;
}

/** ~1 km, like the app's approxGeoPoint: a post never shows where someone lives. */
export const approx = (p: { lat: number; lng: number }) => ({ lat: Math.round(p.lat * 100) / 100, lng: Math.round(p.lng * 100) / 100 });
