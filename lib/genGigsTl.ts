// Tagalog (Taglish, as Filipino job posts are usually written) versions of the
// generated gigs' text (lib/genGigs.ts). Keyed by the English title template;
// {place} is filled with the matching word from PLACES_TL.

/** Same order as PLACES in genGigs.ts. */
export const PLACES_TL = ["condo", "bahay", "apartment", "townhouse", "maliit na opisina", "studio unit"];

export const hoursTl = (h: number) => `Mga ${h} oras na trabaho.`;

/** English title template → [Tagalog title, Tagalog description]. */
export const JOBS_TL: Record<string, [string, string]> = {
  // cleaning
  "Deep cleaning for a {place}": ["Deep cleaning ng {place}", "Linisin nang husto ang {place}: walisin, mag-mop at punasan ang alikabok sa bawat kwarto, linisin ang kusina at mga banyo."],
  "General cleaning, {place}": ["General cleaning ng {place}", "Pangkalahatang linis ng {place}: punasan ang alikabok, mag-vacuum, mag-mop at itapon ang basura."],
  "Move-out cleaning": ["Paglilinis bago lumipat", "Linisin nang buo ang bakanteng {place} bago lumipat ang bagong uupa, kasama ang mga cabinet at bintana."],
  "Kitchen and bathroom cleaning": ["Paglilinis ng kusina at banyo", "Kuskusin ang kusina at dalawang banyo: lababo, tiles, inidoro, kalan at counter."],
  "Post-renovation cleanup": ["Linis pagkatapos ng renovation", "Linisin ang alikabok at kalat pagkatapos ng maliit na renovation at punasan ang lahat ng surface."],
  "Wash and fold laundry": ["Maglaba at magtiklop ng damit", "Labhan, patuyuin at tiklupin ang dalawang basket ng labada; may washing machine sa bahay."],
  "Iron and fold clothes": ["Mamlantsa at magtiklop ng damit", "Plantsahin at tiklupin ang mga 20 piraso ng damit."],
  "Organize closets and storage": ["Ayusin ang aparador at bodega", "Ayusin, bawasan ang kalat at isaayos ang dalawang aparador at isang storage room."],
  "Organize a home office": ["Ayusin ang home office", "Ayusin ang mga papeles, ikabit ang mga shelf at lagyan ng label ang mga storage box sa home office."],
  // moving
  "Help moving to a new {place}": ["Tulong sa paglipat sa bagong {place}", "Tumulong magkarga ng mga kahon at gamit sa truck at magbaba sa bagong {place}."],
  "Load and unload a moving truck": ["Magkarga at magbaba ng gamit sa truck", "Buhatin ang mga kahon at gamit papunta at mula sa inupahang truck; may truck at driver na."],
  "Carry furniture up two floors": ["Magbuhat ng muwebles paakyat ng dalawang palapag", "Iakyat ang sofa, bed frame at cabinet nang dalawang palapag (walang elevator)."],
  "Deliver a sofa and a dining set": ["Mag-deliver ng sofa at dining set", "Kunin ang sofa at dining set sa tindahan at i-deliver sa isang {place}."],
  // delivery
  "Same-day package delivery": ["Same-day delivery ng mga package", "Kunin ang mga selyadong package at i-deliver sa ilang kalapit na address; magpadala ng litrato sa bawat drop-off."],
  "Deliver parcels to 5 stops": ["Mag-deliver ng parcel sa 5 lugar", "Mag-deliver ng limang maliit na parcel sa paligid. Ibibigay ang ruta pagka-hire."],
  "Document courier run": ["Maghatid ng dokumento", "Dalhin ang mga dokumento sa isang opisina, hintayin ang pirmadong kopya at ibalik ito."],
  "Grocery pickup and delivery": ["Mamili ng grocery at i-deliver", "Bilhin ang mga grocery sa listahan (bayad na in advance) at i-deliver sa isang {place}."],
  "Errand run around town": ["Mag-errand sa bayan", "Magbayad ng dalawang bill, kumuha ng parcel at bumili ng ilang gamit sa hardware."],
  "Personal shopping trip": ["Personal shopper sa mall", "Bilhin sa mall ang mga damit at gamit sa bahay na nasa listahan at ihatid ito."],
  "Warehouse packing help": ["Tulong sa pag-pack sa bodega", "Mag-pack at maglagay ng label sa mga order para sa shipping at isalansan para sa pickup."],
  // electrical
  "Fix a tripping circuit breaker": ["Ayusin ang breaker na laging nagti-trip", "Alamin kung bakit laging nagti-trip ang breaker at ayusin ito."],
  "Install ceiling lights": ["Magkabit ng ilaw sa kisame", "Magkabit ng tatlong bagong ilaw sa sala at kusina."],
  "Replace outlets and switches": ["Palitan ang mga outlet at switch", "Palitan ang mga lumang outlet at switch sa isang {place}."],
  "Install a 4-camera CCTV set": ["Magkabit ng CCTV (4 na camera)", "Ikabit ang apat na camera, ilatag ang mga kable at i-set up ang panonood sa phone."],
  "Set up home Wi-Fi": ["I-set up ang Wi-Fi sa bahay", "I-set up ang router at mesh extender para malakas ang signal sa bawat kwarto."],
  "Aircon cleaning and check-up": ["Linis at check-up ng aircon", "Linisin ang dalawang split-type na aircon at tiyaking maayos ang lamig."],
  "Repair a washing machine": ["Ayusin ang washing machine", "Alamin kung bakit hindi umiikot ang washing machine at ayusin kung kaya."],
  "Fix a refrigerator that isn't cooling": ["Ayusin ang ref na hindi lumalamig", "Tingnan ang ref na tumigil sa paglamig at ayusin ito."],
  // plumbing
  "Fix a leaking kitchen sink": ["Ayusin ang tumutulong lababo", "Ayusin ang tagas sa ilalim ng lababo sa kusina at tingnan ang ibang gripo."],
  "Unclog a bathroom drain": ["Alisin ang bara sa drain ng banyo", "Alisin ang bara sa mabagal na drain ng shower sa banyo."],
  "Fix a running toilet": ["Ayusin ang inidorong tuloy-tuloy ang tubig", "Palitan ang flush valve at ayusin ang inidorong hindi tumitigil ang tubig."],
  "Install a shower water heater": ["Magkabit ng water heater sa shower", "Ikabit ang bagong water heater sa shower (nabili na ang unit)."],
  "Fix low water pressure": ["Ayusin ang mahinang tubig", "Alamin kung bakit mahina ang tubig sa kusina at banyo at ayusin ito."],
  // garden
  "Lawn mowing and edging": ["Paggapas ng damo", "Gapasin ang damo, ayusin ang gilid at isilid sa sako ang mga pinagputulan."],
  "Garden cleanup": ["Linis ng hardin", "Bunutin ang mga damo, walisin ang mga dahon at linisin ang mga taniman."],
  "Trim hedges and small trees": ["Putulan ang halamang bakod at maliliit na puno", "Putulan ang halamang bakod at dalawang maliit na puno sa tabi ng bakod."],
  "Plant and mulch flower beds": ["Magtanim sa garden", "Magtanim ng bagong halaman at bulaklak at maglagay ng mulch."],
  "Pressure wash the driveway": ["Pressure wash ng driveway", "I-pressure wash ang driveway at daanan sa harap; may makina na."],
  "Pressure wash a patio and walls": ["Pressure wash ng patio at pader", "I-pressure wash ang sahig ng patio at ang mga pader sa labas."],
  // carpentry
  "Build wooden shelves": ["Gumawa ng kahoy na shelf", "Gumawa at ikabit ang dalawang kahoy na shelf sa sala."],
  "Fix cabinet doors": ["Ayusin ang pinto ng cabinet", "Ayusin ang mga lumaylay na pinto ng cabinet at maluwag na bisagra sa kusina."],
  "Repair a door frame": ["Ayusin ang hamba ng pinto", "Ayusin ang sirang hamba ng pinto at ikabit ulit ang pinto."],
  "Assemble flat-pack furniture": ["Mag-assemble ng muwebles", "I-assemble ang bed frame, aparador at mesa."],
  "Small repairs around the {place}": ["Maliliit na repair sa {place}", "Ilang maliliit na repair: maluwag na hawakan sa hagdan, pintong lumalangitngit at mga kurtinang ikakabit."],
  "Replace cracked floor tiles": ["Palitan ang mga basag na tiles", "Palitan ang mga 10 basag na tiles sa sahig at i-grout ulit."],
  "Tile a bathroom wall": ["Mag-tiles ng pader sa banyo", "Lagyan ng tiles ang isang pader sa banyo (mga 6 m²); may tiles at adhesive na."],
  "Build a small concrete wall": ["Gumawa ng maliit na pader na hollow block", "Gumawa ng mababang pader na hollow block sa tabi ng hardin (mga 5 m)."],
  "Fix cracks in a wall": ["Ayusin ang mga bitak sa pader", "Tapalan at i-plaster ang mga bitak sa pader sa labas."],
  "Fix a leaking roof": ["Ayusin ang tumutulong bubong", "Hanapin at selyuhan ang mga tagas sa yerong bubong bago mag-tag-ulan."],
  "Replace damaged roof sheets": ["Palitan ang sirang yero", "Palitan ang apat na sirang yero sa bubong; may materyales na."],
  "Change a door lock": ["Palitan ang lock ng pinto", "Palitan ang lock ng pinto sa harap at ibigay ang mga bagong susi."],
  "Open a locked cabinet": ["Buksan ang nakalock na cabinet", "Buksan ang nakalock na filing cabinet (nawala ang susi) nang hindi ito nasisira."],
  // painting
  "Paint a bedroom": ["Pinturahan ang kwarto", "Pinturahan ang isang kwarto (pader lang); may pintura at roller na."],
  "Repaint an outside wall": ["Pinturahan ulit ang pader sa labas", "Pinturahan ulit ang bahagi ng pader sa labas ng isang {place}."],
  "Touch-up painting before move-in": ["Touch-up na pintura bago lumipat", "Tapalan ang maliliit na butas at i-touch up ang mga pader ng {place}."],
  "Paint a fence and gate": ["Pinturahan ang bakod at gate", "Lihain at pinturahan ang bakod at ang gate sa harap."],
  // driving
  "Driver for a day trip": ["Driver para sa isang araw", "Imaneho ang aming kotse papunta sa ilang appointment at pabalik."],
  "Airport drop-off and pickup": ["Hatid at sundo sa airport", "Magmaneho papuntang airport at pabalik; may kotse na."],
  "Truck driver for a delivery run": ["Truck driver para sa delivery", "Magmaneho ng 6-wheeler na truck para sa mga delivery; ibibigay ang ruta pagka-hire."],
  "Car wash at home": ["Car wash sa bahay", "Hugasan ang labas ng kotse at i-vacuum ang loob."],
  "Full car detailing": ["Full car detailing ng sedan", "Detailing ng sedan sa loob at labas: hugas, wax, upuan at dashboard."],
  "Change oil and check brakes": ["Change oil at check ng preno", "Palitan ang langis ng makina at tingnan ang preno ng maliit na kotse."],
  "Find a starting problem": ["Alamin kung bakit ayaw mag-start ng kotse", "Minsan ayaw mag-start ng kotse sa umaga; alamin ang dahilan at ayusin."],
  "Replace four tires": ["Palitan ang apat na gulong", "Palitan at i-balance ang apat na gulong (nabili na ang gulong)."],
  "Fix a flat tire": ["Ayusin ang flat na gulong", "Ayusin ang flat na gulong sa bahay at tingnan ang reserba."],
  // food
  "Cook meals for the week": ["Magluto ng ulam para sa isang linggo", "Magluto at hatiin ang tanghalian at hapunan para sa isang linggo."],
  "Kitchen helper for a small event": ["Kitchen helper para sa maliit na handaan", "Tumulong maghanda ng pagkain at maglinis para sa salu-salo ng 30 katao."],
  "Meal prep for a family of 4": ["Magluto para sa pamilya ng apat", "Magluto ng tanghalian at hapunan para sa pamilyang may apat na miyembro."],
  "Pack 50 lunch boxes": ["Mag-pack ng 50 lunch box", "Maghanda at mag-pack ng 50 lunch box para sa event ng opisina."],
  // admin
  "Data entry from paper forms": ["Data entry mula sa papel na form", "I-type ang impormasyon mula sa 200 papel na form papunta sa spreadsheet."],
  "Encode an inventory list": ["Mag-encode ng inventory", "I-encode ang listahan ng stock sa shared spreadsheet at i-check ang mga total."],
  "Check and clean a customer list": ["Linisin ang listahan ng customer", "Hanapin ang mga doble at punan ang kulang na detalye sa listahan ng 1,000 customer."],
  "Organize office files": ["Ayusin ang mga file sa opisina", "Ayusin, lagyan ng label at i-file ang mga dokumento sa opisina."],
  "Virtual assistant for a day": ["Virtual assistant para sa isang araw", "Sumagot sa email, mag-set ng appointment at i-update ang calendar ng isang maliit na negosyo."],
  "Bookkeeping catch-up": ["Humabol sa bookkeeping", "Itala sa libro ang dalawang buwan ng resibo at invoice."],
  "Prepare a monthly financial report": ["Gumawa ng monthly financial report", "I-reconcile ang bank account at gumawa ng simpleng monthly report."],
  // tech
  "Fix bugs on a small website": ["Ayusin ang bugs sa isang maliit na website", "Ayusin ang layout at mga sirang link sa website ng isang maliit na negosyo."],
  "Update a business website": ["I-update ang website ng negosyo", "I-update ang text, litrato at presyo sa website."],
  "Set up an online store": ["I-set up ang online store", "Gumawa ng product pages at payments para sa maliit na online store."],
  "Add a feature to a mobile app": ["Magdagdag ng feature sa mobile app", "Magdagdag ng simpleng booking screen sa kasalukuyang mobile app."],
  "Test a mobile app before launch": ["I-test ang mobile app bago i-launch", "I-test ang app sa iyong phone at i-report ang bugs kasama ang screenshots."],
  "Test a website checkout": ["I-test ang checkout ng website", "Subukan ang checkout ng website sa phone at laptop at i-report ang anumang sira."],
  "Redesign an app's sign-up screens": ["I-redesign ang sign-up screens ng app", "Gumawa ng mas malinis na sign-up at login screens sa Figma."],
  // design
  "Design a logo for a small shop": ["Gumawa ng logo para sa maliit na tindahan", "Gumawa ng simpleng logo na may dalawang color option."],
  "Design a flyer and a poster": ["Gumawa ng flyer at poster", "Gumawa ng flyer at poster para sa pagbubukas ng tindahan."],
  "Edit a short promo video": ["Mag-edit ng maikling promo video", "I-edit ang 1-minutong promo video mula sa mga clip na ibibigay."],
  "Record and edit a podcast episode": ["Mag-record at mag-edit ng podcast", "I-record ang 30-minutong interview at linisin ang audio."],
  "Shoot a short product video": ["Mag-shoot ng maikling product video", "Kumuha ng 1-minutong product video sa tindahan."],
  "Product photos for an online store": ["Product photos para sa online store", "Kunan ng litrato ang 20 produkto sa plain na background."],
  "Photographer for a birthday party": ["Photographer para sa birthday party", "Kumuha ng litrato sa 3-oras na birthday party."],
  "Social media posts for a week": ["Social media posts para sa isang linggo", "Gumawa ng pitong social media post na may caption."],
  "Write product descriptions": ["Sumulat ng product descriptions", "Sumulat ng maikling description para sa 15 produkto."],
  "Translate a short document": ["Mag-translate ng maikling dokumento", "Isalin sa English ang 3-pahinang dokumento."],
  // care
  "Babysitter for an afternoon": ["Babysitter para sa isang hapon", "Bantayan ang dalawang bata (edad 5 at 8) ngayong hapon."],
  "Evening babysitting": ["Babysitter sa gabi", "Bantayan ang isang toddler nang ilang oras sa gabi."],
  "Caregiver for an elderly parent": ["Caregiver para sa matandang magulang", "Samahan ang matandang magulang at tumulong sa pagkain at paalala sa gamot."],
  "Companion for a hospital visit": ["Kasama sa pagpunta sa ospital", "Samahan ang matandang pasyente sa check-up at pauwi."],
  // pets
  "Dog walking, 3 days": ["Dog walking, 3 araw", "Ipasyal ang mabait na katamtamang laki na aso nang 45 minuto, tatlong araw ngayong linggo."],
  "Pet sitting for a weekend": ["Pet sitting ngayong weekend", "Pakainin ang mga alaga, palitan ang tubig at maglinis dalawang beses kada araw ngayong weekend."],
  "Feed and check on two cats": ["Pakainin at bantayan ang dalawang pusa", "Pumunta sa bahay para pakainin ang dalawang pusa at linisin ang litter box."],
  "Bathe and groom a dog": ["Paliguan at i-groom ang aso", "Paliguan, suklayin at gupitan ng kuko ang isang maliit na aso."],
  "Haircut for a poodle": ["Gupit para sa poodle", "Full grooming at gupit para sa isang toy poodle."],
  // tutoring
  "Math tutor for a grade 6 student": ["Math tutor para sa grade 6", "Tulungan ang isang grade 6 na estudyante sa math homework at review para sa exam."],
  "Algebra review before exams": ["Algebra review bago ang exam", "Dalawang review session sa algebra para sa isang high school student."],
  "English conversation practice": ["English conversation practice", "Mag-practice ng English conversation kasama ang isang adult learner."],
  "English reading help for a kid": ["Tulong sa pagbasa sa English para sa bata", "Tulungan ang isang grade 3 na estudyante sa pagbasa at spelling."],
  "Piano lessons for a beginner": ["Piano lessons para sa beginner", "Turuan ng basic na piano ang isang beginner (may keyboard sa bahay)."],
  "Guitar lessons": ["Guitar lessons para sa teenager", "Turuan ng basic na chords sa gitara ang isang teenager."],
  "Personal training session": ["Personal training session sa bahay", "Isang oras na workout session sa bahay para sa beginner."],
  "Homework help after school": ["Tulong sa homework pagkatapos ng klase", "Tulungan ang dalawang bata sa homework pagkatapos ng klase."],
  // events
  "Event setup crew": ["Crew para sa event setup", "Mag-ayos ng upuan, mesa at dekorasyon bago ang event at magligpit pagkatapos."],
  "Set up chairs and tables": ["Mag-ayos ng upuan at mesa", "Ayusin ang mga upuan at mesa para sa 100 bisita sa isang function hall."],
  "Party helper": ["Helper sa party", "Tumulong mag-serve ng pagkain at maglinis sa isang birthday party."],
  "Booth setup for a weekend fair": ["Booth setup para sa weekend fair", "Itayo at iligpit ang booth sa isang weekend fair."],
  // beauty
  "Home service haircut": ["Home service na gupit", "Gupit para sa dalawang tao sa bahay."],
  "Makeup for an evening event": ["Makeup para sa event sa gabi", "Makeup para sa isang tao para sa event sa gabi."],
  "Bridal entourage makeup": ["Makeup para sa bridal entourage", "Makeup para sa tatlong bridesmaid sa umaga ng kasal."],
  "Manicure and pedicure at home": ["Manicure at pedicure sa bahay", "Manicure at pedicure para sa dalawang tao."],
  "Home service massage": ["Home service na massage", "Isang oras na full body massage sa bahay."],
  "Hem and alter a few clothes": ["Magtahi at mag-alter ng damit", "Paikliin ang tatlong pantalon at ayusin ang isang zipper."],
  "Take in a dress": ["Paliitin ang isang dress", "Paliitin ang isang dress para mas sukat bago ang event."],
};

/** Kind key → Tagalog extras (same meaning as the English ones). */
export const EXTRAS_TL: Record<string, string[]> = {
  cleaning: ["Kami na ang bahala sa panlinis.", "Magdala po ng sariling gloves.", "May tubig at merienda sa lugar."],
  moving: ["Kailangang kayang magbuhat ng mabibigat.", "May gloves at strap na ibibigay.", "Libre ang tanghalian ng crew."],
  delivery: ["Plus kung may motor o kotse.", "Hiwalay na ire-reimburse ang gasolina.", "Ibibigay ang buong detalye pagka-hire."],
  electrical: ["Magdala ng sariling gamit.", "Ire-reimburse ang piyesa basta may resibo.", "Kailangan ng karanasan sa installation sa bahay."],
  plumbing: ["Magdala ng sariling gamit.", "Ire-reimburse ang piyesa basta may resibo.", "Magpadala po ng litrato pagkatapos."],
  garden: ["May mga gamit sa lugar.", "Magdala ng gloves.", "May sako para sa mga dahon at damo."],
  carpentry: ["Magdala ng sariling gamit.", "May materyales na.", "Ipapadala ang litrato ng lugar pagka-hire."],
  painting: ["May pintura at gamit na.", "Takpan muna ang sahig bago magpintura.", "Kailangan ng dalawang coat."],
  driving: ["Kailangan ng valid na driver's license.", "Magdala ng sariling gamit kung kailangan.", "Bayad pagkatapos ng trabaho."],
  food: ["May sangkap na.", "Plus kung may karanasan sa food handling.", "May hairnet at apron na."],
  admin: ["May laptop sa lugar.", "Kailangang marunong sa spreadsheet.", "Mas mahalaga ang tama kaysa mabilis."],
  tech: ["Puwedeng remote.", "Magpadala ng maikling report pagkatapos.", "Ibibigay ang access pagka-hire."],
  design: ["Ipadala ang portfolio kapag nag-apply.", "Dalawang round ng revision.", "Ipapadala online ang files."],
  care: ["Mas gusto ang may karanasan sa bata o matanda.", "May pagkain na.", "Maganda kung may references."],
  pets: ["Dapat mahilig sa hayop.", "May treats at gamit na.", "Magpadala ng litrato pagkatapos ng bawat visit."],
  tutoring: ["Mas gusto ang matiyaga at friendly na tutor.", "May learning materials na.", "Puwedeng lingguhan kung maganda ang takbo."],
  events: ["Magsuot ng komportableng damit.", "May pagkain na.", "Dumating sa oras; maaga magsisimula ang setup."],
  beauty: ["Magdala ng sariling kit.", "Magpakita ng sample ng trabaho kapag nag-apply.", "Home service lang."],
};
