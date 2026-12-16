// Generate gigs (Bulk Open Gigs): realistic Open Gigs for the chosen hosts,
// previewed and posted straight from the page. Each gig gets:
//
//   host       one of the chosen hosts (spread evenly)
//   location   filled in by GenerateGigs: a random real street address in the
//              chosen province / state, at least 500 m from the batch's other gigs
//   skill      a skill from the library that matches a kind of work below
//              (skills that match none, e.g. test entries, aren't used)
//   text       a title and description written for that skill
//   pay        an amount that fits the work, in the host's currency
//   schedule   Flexible (the chosen share), or a day within the chosen number of
//              days ahead, during working hours
//
// A host never gets the same title twice (whatever the date), within the batch
// or alongside the host's open gigs; the server enforces the same across admins
// (bulk_gig_locks).

import { EXTRAS_TL, JOBS_TL, PLACES_TL, hoursTl } from "./genGigsTl";

type Range = [number, number];
interface Pay { flat: Range; hourly: Range }

/**
 * A title and the description that goes with it; `only` limits it to the
 * skills it fits; `when` makes it a weather job, only made on a day with that
 * weather (see WeatherTag; without weather a day counts as "growing" and "dry").
 */
type Job = [title: string, description: string, only?: RegExp, when?: WeatherTag];

/**
 * The weather of a gig's day, from the area's forecast (Bulk Open Gigs map):
 * rain, storm, snow, freeze (hard frost), hot, cold, clear; fall and winter
 * (season); growing (lawns and plants grow: no snow, frost or cold) and dry
 * (no rain, storm or snow).
 */
export type WeatherTag = "rain" | "storm" | "snow" | "freeze" | "hot" | "cold" | "clear" | "fall" | "winter" | "growing" | "dry";
const NO_WEATHER: WeatherTag[] = ["growing", "dry"];

/** How much more (or less) of each kind of work a weather brings; kinds not named stay 1. */
const WEATHER_WEIGHT: Partial<Record<WeatherTag, Record<string, number>>> = {
  rain: { garden: 0.3, painting: 0.4, events: 0.5, moving: 0.6, driving: 0.7, delivery: 1.8, cleaning: 1.3, plumbing: 1.6, carpentry: 1.3, electrical: 1.2, food: 1.4, admin: 1.2, tech: 1.2, design: 1.2, tutoring: 1.2 },
  storm: { garden: 0.4, painting: 0.2, events: 0.2, moving: 0.3, driving: 0.4, delivery: 1.2, cleaning: 1.5, plumbing: 2, carpentry: 1.8, electrical: 1.5, food: 1.3 },
  snow: { painting: 0.3, events: 0.6, moving: 0.6, driving: 1.3, delivery: 1.7, plumbing: 1.4, electrical: 1.3, care: 1.2, food: 1.3, garden: 1.3 },
  freeze: { plumbing: 1.3, electrical: 1.3, painting: 0.3, garden: 0.6, events: 0.7 },
  cold: { garden: 0.6, painting: 0.5, events: 0.8 },
  hot: { electrical: 1.6, driving: 1.3, garden: 1.2, delivery: 1.2 },
  clear: { garden: 1.3, painting: 1.2, moving: 1.2, events: 1.3, driving: 1.2 },
  fall: { garden: 1.2 },
};
/** A weather job on a day with its weather is this much likelier than the others. */
const WEATHER_JOB_BOOST = 2;

/** Where the work happens — generated gigs get a real place of this kind (api/admin/bulk-gigs/places). */
export type GenSite = "home" | "shop" | "office" | "venue";

interface Kind {
  key: string;
  site: GenSite;
  /** Matches a skill name. */
  match: RegExp;
  /** A skill gets the jobs whose `only` matches it; if none do, the jobs without `only`. */
  jobs: Job[];
  extras: string[];
  hours: Range;
  /** Chance the gig pays hourly. */
  hourly: number;
  /** Chance of 2–3 workers instead of 1. */
  crew: number;
  pay: { PHP: Pay; USD: Pay };
}

const KINDS: Kind[] = [
  {
    key: "cleaning", site: "home", match: /clean|housekeep|janitor|laundry|maid|organi[sz]/i,
    jobs: [
      ["Deep cleaning for a {place}", "Deep clean of a {place}: sweep, mop and dust every room, clean the kitchen and bathrooms."],
      ["General cleaning, {place}", "General cleaning of a {place}: dust, vacuum, mop, and take out the trash."],
      ["Move-out cleaning", "Full clean of an empty {place} before new tenants move in, including cabinets and windows."],
      ["Kitchen and bathroom cleaning", "Scrub the kitchen and two bathrooms: sinks, tiles, toilet, stove and counters."],
      ["Post-renovation cleanup", "Clean up dust and debris after a small renovation and wipe down all surfaces."],
      ["Flood cleanup at a {place}", "Clean mud and water out of a {place} after the flooding: mop and scrub the floors and wash down the furniture.", undefined, "storm"],
      ["Wash and fold laundry", "Wash, dry and fold two baskets of laundry; washing machine on site.", /laundry/i],
      ["Iron and fold clothes", "Iron and fold about 20 pieces of clothing.", /laundry/i],
      ["Organize closets and storage", "Sort, declutter and organize two closets and a storage room.", /organi[sz]/i],
      ["Organize a home office", "Sort papers, set up shelves and label storage boxes in a home office.", /organi[sz]/i],
    ],
    extras: ["Cleaning supplies are provided.", "Please bring your own gloves.", "Water and snacks are available on site."],
    hours: [2, 6], hourly: 0.35, crew: 0.2,
    pay: { PHP: { flat: [500, 1500], hourly: [120, 220] }, USD: { flat: [60, 180], hourly: [18, 30] } },
  },
  {
    key: "moving", site: "home", match: /moving|hauling|mover|furniture deliver/i,
    jobs: [
      ["Help moving to a new {place}", "Help load boxes and furniture into a truck and unload at the new {place}."],
      ["Load and unload a moving truck", "Carry boxes and furniture to and from a rented truck; the truck and driver are provided."],
      ["Carry furniture up two floors", "Carry a sofa, a bed frame and a cabinet up two floors (no elevator)."],
      ["Deliver a sofa and a dining set", "Pick up a sofa and a dining set from a shop and deliver them to a {place}.", /deliver/i],
    ],
    extras: ["Must be able to lift heavy items.", "Gloves and straps provided.", "Lunch provided for the crew."],
    hours: [3, 6], hourly: 0.25, crew: 0.6,
    pay: { PHP: { flat: [1200, 2800], hourly: [150, 250] }, USD: { flat: [120, 300], hourly: [22, 35] } },
  },
  {
    key: "delivery", site: "shop", match: /deliver|courier|errand|grocery|logistic|shopper|messenger/i,
    jobs: [
      ["Same-day package delivery", "Pick up sealed packages and deliver them to a few nearby addresses; send a photo at each drop-off."],
      ["Deliver parcels to 5 stops", "Deliver five small parcels around the area. The route is shared after hiring."],
      ["Document courier run", "Bring documents to an office, wait for a signed copy and bring it back.", /courier|messenger|deliver/i],
      ["Grocery pickup and delivery", "Buy groceries from a list (paid in advance) and deliver them to a {place}.", /grocery|shopper|errand/i],
      ["Errand run around town", "Pay two bills, pick up a parcel and buy a few items from the hardware store.", /errand/i],
      ["Personal shopping trip", "Buy clothes and household items from a list at the mall and drop them off.", /shopper/i],
      ["Warehouse packing help", "Pack and label orders for shipping and stack them for pickup.", /logistic/i],
    ],
    extras: ["A motorcycle or car is a plus.", "Fuel is reimbursed separately.", "You'll get the full details after hiring."],
    hours: [1, 4], hourly: 0.25, crew: 0.05,
    pay: { PHP: { flat: [250, 800], hourly: [100, 160] }, USD: { flat: [25, 70], hourly: [16, 25] } },
  },
  {
    key: "electrical", site: "home", match: /electric|wiring|cctv|wi-?fi|air ?con|aircon|appliance/i,
    jobs: [
      ["Fix a tripping circuit breaker", "Find out why the breaker keeps tripping and fix it.", /electric|wiring/i],
      ["Install ceiling lights", "Install three new light fixtures in the living room and kitchen.", /electric|wiring/i],
      ["Replace outlets and switches", "Replace old outlets and switches in a {place}.", /electric|wiring/i],
      ["Install a 4-camera CCTV set", "Mount four cameras, run the cables and set up phone viewing.", /cctv/i],
      ["Set up home Wi-Fi", "Set up a router and a mesh extender so every room gets a good signal.", /wi-?fi/i],
      ["Aircon cleaning and check-up", "Clean two split-type aircon units and check that they cool properly.", /air ?con|aircon/i],
      ["Repair a washing machine", "Find out why the washing machine won't spin and fix it if possible.", /appliance/i],
      ["Fix a refrigerator that isn't cooling", "Check a refrigerator that stopped cooling and repair it.", /appliance/i],
    ],
    extras: ["Bring your own tools.", "Parts are reimbursed with a receipt.", "Experience with home installations required."],
    hours: [2, 5], hourly: 0.3, crew: 0.1,
    pay: { PHP: { flat: [800, 2500], hourly: [120, 220] }, USD: { flat: [80, 250], hourly: [35, 60] } },
  },
  {
    key: "plumbing", site: "home", match: /plumb|pipe|drain/i,
    jobs: [
      ["Fix a leaking kitchen sink", "Repair a leak under the kitchen sink and check the other faucets."],
      ["Unclog a bathroom drain", "Clear a slow, clogged drain in the bathroom shower."],
      ["Fix a running toilet", "Replace the flush valve and fix a toilet that keeps running."],
      ["Install a shower water heater", "Install a new shower water heater (unit already bought)."],
      ["Fix low water pressure", "Find out why the kitchen and bathroom have low water pressure and fix it."],
      ["Unclog drains after heavy rain", "Clear the clogged drains and the outside canal so the rainwater flows out again.", undefined, "rain"],
      ["Thaw and fix frozen pipes", "Thaw the frozen water pipes safely, fix any that cracked and wrap them against the cold.", undefined, "freeze"],
    ],
    extras: ["Bring your own tools.", "Parts are reimbursed with a receipt.", "Please send photos when done."],
    hours: [1, 4], hourly: 0.3, crew: 0.05,
    pay: { PHP: { flat: [700, 2500], hourly: [110, 200] }, USD: { flat: [80, 250], hourly: [35, 60] } },
  },
  {
    key: "garden", site: "home", match: /garden|landscap|grounds|lawn|yard|pressure wash/i,
    jobs: [
      ["Lawn mowing and edging", "Mow the lawn, trim the edges and bag the clippings.", undefined, "growing"],
      ["Garden cleanup", "Pull weeds, rake leaves and clean up the garden beds."],
      ["Trim hedges and small trees", "Trim the hedges and two small trees along the fence."],
      ["Plant and mulch flower beds", "Plant new shrubs and flowers and spread mulch.", undefined, "growing"],
      ["Shovel snow from a driveway", "Shovel the snow off the driveway, the front steps and the walkway, then spread salt.", undefined, "snow"],
      ["Clear snow in front of a shop", "Clear the snow from the sidewalk and parking spots in front of a small shop; shovels and salt provided.", undefined, "snow"],
      ["Rake and bag fall leaves", "Rake the leaves in the front and back yard and bag them for pickup.", undefined, "fall"],
      ["Clean the gutters", "Clear the leaves out of the gutters and downspouts before the weather turns.", undefined, "fall"],
      ["Clear fallen branches after a storm", "Cut up and haul away fallen branches and debris from the yard after the storm.", undefined, "storm"],
      ["Pressure wash the driveway", "Pressure wash the driveway and the front walkway; machine provided.", /pressure/i],
      ["Pressure wash a patio and walls", "Pressure wash the patio floor and the outside walls.", /pressure/i],
    ],
    extras: ["Tools are available on site.", "Bring gloves.", "Green waste bags provided."],
    hours: [2, 6], hourly: 0.35, crew: 0.25,
    pay: { PHP: { flat: [400, 1600], hourly: [90, 150] }, USD: { flat: [50, 200], hourly: [20, 35] } },
  },
  {
    key: "carpentry", site: "home", match: /carpent|wood|furniture|handyman|tile|mason|roof|assembl|locksmith/i,
    jobs: [
      ["Build wooden shelves", "Build and mount two wooden shelves in the living room.", /carpent|wood/i],
      ["Fix cabinet doors", "Fix sagging cabinet doors and loose hinges in the kitchen.", /carpent|wood|handyman/i],
      ["Repair a door frame", "Repair a broken door frame and rehang the door.", /carpent|wood|handyman/i],
      ["Assemble flat-pack furniture", "Assemble a bed frame, a wardrobe and a desk.", /assembl|furniture|handyman/i],
      ["Small repairs around the {place}", "A list of small repairs: a loose railing, a squeaky door, curtain rods to mount.", /handyman/i],
      ["Replace cracked floor tiles", "Replace about 10 cracked floor tiles and re-grout.", /tile/i],
      ["Tile a bathroom wall", "Tile one bathroom wall (about 6 m²); tiles and adhesive provided.", /tile/i],
      ["Build a small concrete wall", "Build a low hollow-block wall along the garden (about 5 m).", /mason/i],
      ["Fix cracks in a wall", "Patch and plaster cracks in an outside wall.", /mason/i],
      ["Fix a leaking roof", "Find and seal the leaks on a metal roof before the rainy season.", /roof/i],
      ["Replace damaged roof sheets", "Replace four damaged roof sheets; materials provided.", /roof/i],
      ["Change a door lock", "Replace the front door lock and hand over the new keys.", /locksmith/i],
      ["Open a locked cabinet", "Open a locked filing cabinet (key lost) without damaging it.", /locksmith/i],
    ],
    extras: ["Bring your own tools.", "Materials are provided.", "Photos of the work area are shared after hiring."],
    hours: [2, 6], hourly: 0.3, crew: 0.15,
    pay: { PHP: { flat: [500, 2600], hourly: [100, 200] }, USD: { flat: [60, 250], hourly: [30, 55] } },
  },
  {
    key: "painting", site: "home", match: /paint/i,
    jobs: [
      ["Paint a bedroom", "Paint one bedroom (walls only); paint and rollers are provided."],
      ["Repaint an outside wall", "Repaint a section of the outside wall of a {place}.", undefined, "dry"],
      ["Touch-up painting before move-in", "Patch small holes and touch up the walls of a {place}."],
      ["Paint a fence and gate", "Sand and paint the fence and the front gate.", undefined, "dry"],
    ],
    extras: ["Paint and tools provided.", "Please cover the floor before painting.", "Two coats needed."],
    hours: [3, 8], hourly: 0.25, crew: 0.3,
    pay: { PHP: { flat: [1000, 2500], hourly: [120, 230] }, USD: { flat: [120, 350], hourly: [25, 40] } },
  },
  {
    key: "driving", site: "home", match: /driv|chauffeur|car wash|detailing|automotive|tire|vehicle/i,
    jobs: [
      ["Driver for a day trip", "Drive our car to a few appointments and back.", /driv|chauffeur/i],
      ["Airport drop-off and pickup", "Drive to the airport and back; car provided.", /driv|chauffeur/i],
      ["Truck driver for a delivery run", "Drive a 6-wheeler truck for a round of deliveries; route shared after hiring.", /heavy|truck|vehicle/i],
      ["Car wash at home", "Wash the car outside and vacuum the interior.", /car wash|detailing/i],
      ["Full car detailing", "Interior and exterior detailing of a sedan: wash, wax, seats and dashboard.", /detailing|car wash/i],
      ["Change oil and check brakes", "Change the engine oil and check the brakes of a small car.", /automotive/i],
      ["Find a starting problem", "The car won't start some mornings; find the cause and fix it.", /automotive/i],
      ["Replace four tires", "Replace and balance four tires (tires already bought).", /tire/i],
      ["Fix a flat tire", "Fix a flat tire at home and check the spare.", /tire/i],
    ],
    extras: ["Valid driver's license required.", "Bring your own tools if needed.", "Payment on completion."],
    hours: [2, 8], hourly: 0.35, crew: 0.05,
    pay: { PHP: { flat: [300, 1500], hourly: [100, 180] }, USD: { flat: [40, 180], hourly: [20, 35] } },
  },
  {
    key: "food", site: "home", match: /meal|cook|food|kitchen|baking|catering/i,
    jobs: [
      ["Cook meals for the week", "Prepare and portion lunches and dinners for the week."],
      ["Kitchen helper for a small event", "Help prepare food and clean up for a gathering of 30 people."],
      ["Meal prep for a family of 4", "Cook lunch and dinner for a family of four."],
      ["Pack 50 lunch boxes", "Prepare and pack 50 lunch boxes for an office event.", /pack/i],
    ],
    extras: ["Ingredients are provided.", "Food handling experience is a plus.", "Hairnet and apron provided."],
    hours: [2, 6], hourly: 0.3, crew: 0.2,
    pay: { PHP: { flat: [500, 1500], hourly: [100, 170] }, USD: { flat: [60, 180], hourly: [18, 28] } },
  },
  {
    key: "admin", site: "office", match: /admin|data|clerical|virtual assist|computer|bookkeep|account|organization and time/i,
    jobs: [
      ["Data entry from paper forms", "Type information from 200 paper forms into a spreadsheet.", /data|computer|admin|clerical/i],
      ["Encode an inventory list", "Encode the stock list into a shared spreadsheet and check the totals.", /data|computer|admin/i],
      ["Check and clean a customer list", "Find duplicates and fix missing details in a 1,000-row customer list.", /data/i],
      ["Organize office files", "Sort, label and file office documents.", /admin|clerical|organization/i],
      ["Virtual assistant for a day", "Answer emails, set appointments and update the calendar for a small business.", /virtual|admin/i],
      ["Bookkeeping catch-up", "Record two months of receipts and invoices in the books.", /bookkeep|account/i],
      ["Prepare a monthly financial report", "Reconcile the bank account and prepare a simple monthly report.", /account|bookkeep/i],
    ],
    extras: ["Laptop provided on site.", "Basic spreadsheet skills needed.", "Accuracy matters more than speed."],
    hours: [2, 8], hourly: 0.45, crew: 0.1,
    pay: { PHP: { flat: [450, 1500], hourly: [120, 200] }, USD: { flat: [50, 180], hourly: [18, 30] } },
  },
  {
    key: "tech", site: "office", match: /develop|programm|web|\bapps?\b|software|testing|tester|\bui\b|\bux\b/i,
    jobs: [
      ["Fix bugs on a small website", "Fix layout issues and broken links on a small business website.", /develop|programm|web/i],
      ["Update a business website", "Update text, photos and prices on the website.", /web|develop/i],
      ["Set up an online store", "Set up product pages and payments for a small online store.", /web|develop|programm/i],
      ["Add a feature to a mobile app", "Add a simple booking screen to an existing mobile app.", /\bapps?\b|develop|programm/i],
      ["Test a mobile app before launch", "Test the app on your phone and report bugs with screenshots.", /test/i],
      ["Test a website checkout", "Go through the website checkout on phone and laptop and report anything broken.", /test/i],
      ["Redesign an app's sign-up screens", "Design cleaner sign-up and login screens in Figma.", /\bui\b|\bux\b/i],
    ],
    extras: ["Can be done remotely.", "Share a short report when done.", "Access is given after hiring."],
    hours: [2, 8], hourly: 0.45, crew: 0.05,
    pay: { PHP: { flat: [1000, 4000], hourly: [200, 400] }, USD: { flat: [100, 400], hourly: [30, 60] } },
  },
  {
    key: "design", site: "office", match: /design|graphic|video|audio|photo|social media|content|writ|translat|\bedit/i,
    jobs: [
      ["Design a logo for a small shop", "Design a simple logo with two color options.", /graphic|design/i],
      ["Design a flyer and a poster", "Design a flyer and a poster for a store opening.", /graphic|design/i],
      ["Edit a short promo video", "Edit a 1-minute promo video from the clips provided.", /video|edit|audio/i],
      ["Record and edit a podcast episode", "Record a 30-minute interview and clean up the audio.", /audio/i],
      ["Shoot a short product video", "Film a 1-minute product video at the shop.", /video/i],
      ["Product photos for an online store", "Photograph 20 products on a plain background.", /photo/i],
      ["Photographer for a birthday party", "Take photos during a 3-hour birthday party.", /photo/i],
      ["Social media posts for a week", "Create seven social media posts with captions.", /social media/i],
      ["Write product descriptions", "Write short descriptions for 15 products.", /content|writ/i],
      ["Translate a short document", "Translate a 3-page document into English.", /translat/i],
    ],
    extras: ["Share your portfolio when applying.", "Two rounds of revisions.", "Files delivered online."],
    hours: [2, 8], hourly: 0.3, crew: 0.05,
    pay: { PHP: { flat: [800, 3500], hourly: [150, 350] }, USD: { flat: [80, 350], hourly: [25, 55] } },
  },
  {
    key: "care", site: "home", match: /babysit|caregiv|elder|nanny|child/i,
    jobs: [
      ["Babysitter for an afternoon", "Look after two kids (ages 5 and 8) for the afternoon.", /babysit|nanny|child/i],
      ["Evening babysitting", "Babysit a toddler for a few hours in the evening.", /babysit|nanny|child/i],
      ["Caregiver for an elderly parent", "Keep an elderly parent company and help with meals and medicine reminders.", /caregiv|elder/i],
      ["Companion for a hospital visit", "Accompany an elderly patient to a check-up and back.", /caregiv|elder/i],
    ],
    extras: ["Experience with children or seniors preferred.", "Meals provided.", "References appreciated."],
    hours: [3, 8], hourly: 0.6, crew: 0,
    pay: { PHP: { flat: [500, 1200], hourly: [100, 180] }, USD: { flat: [60, 160], hourly: [18, 28] } },
  },
  {
    key: "pets", site: "home", match: /pet|dog|groom/i,
    jobs: [
      ["Dog walking, 3 days", "Walk a friendly medium-sized dog for 45 minutes, three days this week.", /dog|walk/i],
      ["Pet sitting for a weekend", "Feed the pets, refill water and clean up twice a day over the weekend.", /sitting|sitter|pet sit/i],
      ["Feed and check on two cats", "Visit the house to feed two cats and clean the litter box.", /sitting|sitter|pet sit/i],
      ["Bathe and groom a dog", "Bathe, brush and trim the nails of a small dog.", /groom/i],
      ["Haircut for a poodle", "Full grooming and haircut for a toy poodle.", /groom/i],
    ],
    extras: ["Must love animals.", "Treats and supplies provided.", "Send a photo after each visit."],
    hours: [1, 3], hourly: 0.3, crew: 0,
    pay: { PHP: { flat: [250, 600], hourly: [90, 150] }, USD: { flat: [20, 60], hourly: [15, 25] } },
  },
  {
    key: "tutoring", site: "home", match: /tutor|teach|lesson|coach|trainer/i,
    jobs: [
      ["Math tutor for a grade 6 student", "Help a grade 6 student with math homework and review for exams.", /math/i],
      ["Algebra review before exams", "Two review sessions on algebra for a high school student.", /math/i],
      ["English conversation practice", "Practice English conversation with an adult learner.", /english/i],
      ["English reading help for a kid", "Help a grade 3 student with reading and spelling.", /english/i],
      ["Piano lessons for a beginner", "Teach basic piano to a beginner (keyboard on site).", /music/i],
      ["Guitar lessons", "Teach basic guitar chords to a teenager.", /music/i],
      ["Personal training session", "One-hour workout session at home for a beginner.", /trainer|coach/i],
      ["Homework help after school", "Help two kids with homework after school.", /tutor|teach/i],
    ],
    extras: ["Patient and friendly tutors preferred.", "Learning materials provided.", "Can be weekly if it works out."],
    hours: [1, 3], hourly: 0.6, crew: 0,
    pay: { PHP: { flat: [350, 1500], hourly: [150, 350] }, USD: { flat: [30, 120], hourly: [20, 45] } },
  },
  {
    key: "events", site: "venue", match: /event|setup|usher|party/i,
    jobs: [
      ["Event setup crew", "Set up chairs, tables and decorations before the event and pack up after."],
      ["Set up chairs and tables", "Arrange chairs and tables for 100 guests at a function hall."],
      ["Party helper", "Help serve food and clean up during a birthday party."],
      ["Booth setup for a weekend fair", "Set up and take down a booth at a weekend fair."],
    ],
    extras: ["Wear comfortable clothes.", "Meals provided.", "Be on time; setup starts early."],
    hours: [3, 8], hourly: 0.3, crew: 0.6,
    pay: { PHP: { flat: [500, 1500], hourly: [100, 150] }, USD: { flat: [60, 200], hourly: [18, 30] } },
  },
  {
    key: "beauty", site: "home", match: /hair|makeup|nail|massage|barber|tailor|sew|alteration/i,
    jobs: [
      ["Home service haircut", "Haircut for two people at home.", /hair|barber/i],
      ["Makeup for an evening event", "Makeup for one person for an evening event.", /makeup/i],
      ["Bridal entourage makeup", "Makeup for three bridesmaids on the wedding morning.", /makeup/i],
      ["Manicure and pedicure at home", "Manicure and pedicure for two people.", /nail/i],
      ["Home service massage", "One-hour full body massage at home.", /massage/i],
      ["Hem and alter a few clothes", "Hem three pairs of pants and fix a zipper.", /tailor|sew|alteration/i],
      ["Take in a dress", "Take in a dress for a better fit before an event.", /tailor|sew|alteration/i],
    ],
    extras: ["Bring your own kit.", "Share sample work when applying.", "Home service only."],
    hours: [1, 3], hourly: 0.2, crew: 0,
    pay: { PHP: { flat: [300, 1200], hourly: [150, 300] }, USD: { flat: [30, 120], hourly: [25, 45] } },
  },
];

const PLACES = ["condo", "house", "apartment", "townhouse", "small office", "studio unit"];

/** The jobs that fit a skill of this kind (generic ones when none name it). */
function jobsFor(kind: Kind, skill: string): Job[] {
  const named = kind.jobs.filter((j) => j[2]?.test(skill));
  if (named.length) return named;
  return kind.jobs.filter((j) => !j[2]);
}

/** Skills from the library the generator can write gigs for. */
export function usableSkills(skills: string[]): { skill: string; kind: Kind }[] {
  return skills.flatMap((skill) => {
    const kind = KINDS.find((k) => k.match.test(skill));
    return kind && jobsFor(kind, skill).length ? [{ skill, kind }] : [];
  });
}

export interface GenHost {
  id: string;
  email: string;
  name: string;
  currencyCode: string;
  /** The host's country (ISO 2-letter), or "" when unknown. Gigs are only made in it. */
  countryCode: string;
  /**
   * Unverified host: the most one gig may pay (amount × workers, in
   * currencyCode) under the unverified limit. Undefined = no limit.
   */
  maxPay?: number;
  /** The host's own gig locations. */
  spots: { address: string; lat: number; lng: number }[];
  /** Titles of the host's open gigs (see takenKey). */
  taken: Set<string>;
}

export interface GenGig {
  /** Stable within this batch (React key, photo slots). */
  id: string;
  hostId: string;
  hostEmail: string;
  hostName: string;
  skill: string;
  title: string;
  /** The English title: the duplicate key, so a job counts once whatever the language. */
  lockTitle: string;
  lang: "en" | "tl";
  /** Pay lowered to fit the host's unverified limit. */
  capped: boolean;
  description: string;
  experience: "entry" | "intermediate" | "expert";
  payType: "flat" | "hourly";
  amount: number;
  currencyCode: string;
  workers: number;
  hours: number;
  /** ms, or null for Flexible. */
  scheduledAt: number | null;
  address: string;
  lat: number;
  lng: number;
  /** The kind of place the work happens at; a real one is looked up for it. */
  site: GenSite;
  /** City / province / country of a real place found for this gig (skips the map lookup when posting). */
  place?: Record<string, string>;
}

/** Metres between two points. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

const rnd = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)];
const between = ([a, b]: Range) => a + Math.random() * (b - a);
const roundTo = (v: number, step: number) => Math.max(step, Math.round(v / step) * step);

/** Same title key as the server's lock: one gig per host + title. */
export const takenKey = (title: string) => title.toLowerCase().replace(/\s+/g, " ").trim();

function amountFor(kind: Kind, currency: string, payType: "flat" | "hourly"): number {
  const usd = currency !== "PHP";
  const v = between(kind.pay[usd ? "USD" : "PHP"][payType]);
  return usd ? roundTo(v, payType === "hourly" ? 1 : 5) : roundTo(v, payType === "hourly" ? 5 : 50);
}

/** Smallest pay worth posting; an unverified host with less room left gets no gigs. */
export const minPay = (currency: string) => (currency === "PHP" ? 100 : 5);

export interface GenOptions {
  /** 0–100: share of gigs that are Flexible (no date). */
  flexiblePct: number;
  /** Dated gigs fall from tomorrow up to this many days ahead. */
  daysAhead: number;
  /** 0–100: share of gigs written in Tagalog (Philippine gigs). */
  tagalogPct?: number;
  /**
   * The weather on a gig's day (scheduledAt, or null for Flexible: today), from
   * the area's forecast. Without it every day counts as "growing" and "dry".
   */
  weather?: (scheduledAt: number | null) => WeatherTag[];
}

/** How likely a job is on a day with this weather (0: not that day). */
function weatherWeight(kind: Kind, job: Job, tags: WeatherTag[]): number {
  if (job[3] && !tags.includes(job[3])) return 0;
  let w = job[3] ? WEATHER_JOB_BOOST : 1;
  for (const t of tags) w *= WEATHER_WEIGHT[t]?.[kind.key] ?? 1;
  return w;
}

/**
 * `count` gigs spread over `hosts`, or fewer when the hosts run out of
 * titles (each host gets a title once).
 */
export function generateGigs(count: number, hosts: GenHost[], skills: string[], opts: GenOptions = { flexiblePct: 30, daysAhead: 60 }): GenGig[] {
  const usable = usableSkills(skills);
  if (!usable.length) throw new Error("No skill in the skills library matches a kind of work the generator knows.");
  // The address is filled in afterwards (a real place in the chosen area).
  // Unverified hosts with (almost) nothing left under their limit can't post.
  const located = hosts.filter((h) => h.maxPay == null || h.maxPay >= minPay(h.currencyCode));
  if (!located.length) throw new Error(hosts.length ? "None of the chosen hosts can post: the unverified ones have reached their limit." : "No host to make gigs for.");

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const shuffle = <T,>(xs: T[]): T[] => {
    for (let i = xs.length - 1; i > 0; i--) { const j = rnd(i + 1); [xs[i], xs[j]] = [xs[j], xs[i]]; }
    return xs;
  };
  // Every job a skill can have, once per title template (a job shared by two
  // skills of the same kind goes to one of them).
  const byTemplate = new Map<string, { skill: string; kind: Kind; job: Job }[]>();
  for (const u of usable) for (const job of jobsFor(u.kind, u.skill)) {
    const list = byTemplate.get(job[0]) ?? [];
    list.push({ ...u, job });
    byTemplate.set(job[0], list);
  }
  // Every way a job's title can read (each place word, English and Tagalog).
  const variants = (t: string) => {
    const forms = [t, ...(JOBS_TL[t] ? [JOBS_TL[t][0]] : [])];
    return forms.flatMap((f) => (f.includes("{place}") ? [...PLACES, ...PLACES_TL].map((p) => f.replace(/\{place\}/g, p)) : [f]));
  };
  // Each host's own queue of titles it doesn't have yet, in random order.
  const queues = shuffle([...located]).map((host) => ({
    host,
    left: shuffle([...byTemplate.keys()].filter((t) => !variants(t).some((v) => host.taken.has(takenKey(v))))),
  }));
  const out: GenGig[] = [];

  const pickDate = (): number | null => {
    if (Math.random() * 100 < opts.flexiblePct) return null;
    const d = new Date(today.getTime() + (1 + rnd(Math.max(1, opts.daysAhead))) * 86_400_000);
    d.setHours(7 + rnd(11), rnd(2) * 30, 0, 0);
    return d.getTime();
  };

  for (let i = 0; out.length < count && queues.some((q) => q.left.length); i++) {
    const q = queues[i % queues.length];
    if (!q.left.length) continue;
    const host = q.host;
    // The day first, then a job that fits its weather (more delivery on a rainy
    // day, snow shoveling only when it snows). A few days are tried; if none
    // fits any job left, the host's last job is dropped.
    let scheduledAt: number | null = null, at = -1;
    for (let t = 0; t < 3 && at < 0; t++) {
      scheduledAt = pickDate();
      const tags = opts.weather?.(scheduledAt) ?? NO_WEATHER;
      const ws = q.left.map((tp) => Math.max(0, ...byTemplate.get(tp)!.map((o) => weatherWeight(o.kind, o.job, tags))));
      let r = Math.random() * ws.reduce((a, b) => a + b, 0);
      if (r > 0) at = ws.findIndex((w) => (r -= w) < 0);
      if (at < 0 && r > 0) at = ws.length - 1;
    }
    if (at < 0) { q.left.pop(); continue; }
    const template = q.left.splice(at, 1)[0];
    const tags = opts.weather?.(scheduledAt) ?? NO_WEATHER;
    const fits = byTemplate.get(template)!.filter((o) => weatherWeight(o.kind, o.job, tags) > 0);
    const { skill, kind, job: [rawTitle, rawTask] } = pick(fits.length ? fits : byTemplate.get(template)!);
    const pi = rnd(PLACES.length);
    const tl = JOBS_TL[rawTitle] && Math.random() * 100 < (opts.tagalogPct ?? 0) ? JOBS_TL[rawTitle] : null;
    const place = tl ? PLACES_TL[pi] : PLACES[pi];
    const lockTitle = rawTitle.replace(/\{place\}/g, PLACES[pi]);
    const title = (tl ? tl[0] : rawTitle).replace(/\{place\}/g, place);

    const payType: "flat" | "hourly" = Math.random() < kind.hourly ? "hourly" : "flat";
    let hours = Math.max(1, Math.round(between(kind.hours)));
    let amount = amountFor(kind, host.currencyCode, payType);
    let workers = Math.random() < kind.crew ? 2 + rnd(2) : 1;
    // Unverified host: the gig must fit the limit (amount × workers, as the
    // server checks). One worker first, then a lower pay; a flat gig also gets
    // fewer hours, so the pay per hour still makes sense.
    let capped = false;
    if (host.maxPay != null && amount * workers > host.maxPay) {
      capped = true;
      workers = 1;
      if (amount > host.maxPay) {
        const usd = host.currencyCode !== "PHP";
        const step = usd ? (payType === "hourly" ? 1 : 5) : (payType === "hourly" ? 5 : 50);
        amount = Math.max(1, Math.floor(host.maxPay / step) * step || Math.floor(host.maxPay));
        if (payType === "flat") {
          const perHour = kind.pay[usd ? "USD" : "PHP"].hourly[0];
          hours = Math.max(1, Math.min(hours, Math.floor(amount / perHour)));
        }
      }
    }
    const r = Math.random();
    const spot = host.spots.length ? pick(host.spots) : { address: "", lat: 0, lng: 0 };
    out.push({
      id: `g${out.length}_${Math.random().toString(36).slice(2, 7)}`,
      hostId: host.id, hostEmail: host.email, hostName: host.name,
      skill, title, lockTitle, lang: tl ? "tl" : "en", capped,
      description: tl
        ? [tl[1].replace(/\{place\}/g, place), pick(EXTRAS_TL[kind.key] ?? kind.extras), hoursTl(hours)].join(" ")
        : [rawTask.replace(/\{place\}/g, place), pick(kind.extras), `About ${hours} hour${hours === 1 ? "" : "s"} of work.`].join(" "),
      experience: r < 0.6 ? "entry" : r < 0.9 ? "intermediate" : "expert",
      payType, amount, currencyCode: host.currencyCode,
      workers,
      hours, scheduledAt,
      address: spot.address, lat: spot.lat, lng: spot.lng, site: kind.site,
    });
  }
  return out;
}
