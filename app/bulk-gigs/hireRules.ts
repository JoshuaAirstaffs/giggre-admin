// The app's Post to Hire limits (giggre_app lib/features/hire_posts/hire_post.dart
// and firestore.rules → hire_posts). Keep in step with the app.

export const HIRE = {
  messageMin: 20,
  messageMax: 500,
  /** Days a post stays up after posting. */
  days: 14,
  maxSkills: 3,
  /** Live posts per account at once. */
  maxLive: 3,
  /** Posts an account may keep in total: doc ids {uid}_1 … {uid}_10. */
  slots: 10,
  /** The app's host list reads only the first 100 active posts (workers_for_hire_section.dart). */
  appReads: 100,
} as const;

/** Phone numbers, emails, links and social accounts: the app's _contactPattern. */
const CONTACT = new RegExp(
  String.raw`(\+?\d[\d\s\-().]{6,}\d)` +
  String.raw`|([\w.+-]+@[\w-]+\.[\w.]+)` +
  String.raw`|(https?://|www\.)` +
  String.raw`|\b[\w-]+\.(com|ph|net|org|me|io|co)\b` +
  String.raw`|\b(facebook|fb|messenger|viber|whatsapp|telegram|instagram|ig|gcash)\b`,
  "i",
);

export const hireContactIn = (text: string) => CONTACT.test(text);

export const hireSlotIds = (uid: string) => Array.from({ length: HIRE.slots }, (_, i) => `${uid}_${i + 1}`);
