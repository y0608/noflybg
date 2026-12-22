// The official file lists names, emails and phones of individual people. NoFlyBG never stores or shows them:
// each authority keeps only notes on how its contact differs from the usual one.

const FREE_MAIL = /@(gmail\.com|abv\.bg|mail\.bg|live\.\w+|yahoo\.\w+|hotmail\.\w+)$/i;
const MOBILE = /(?:^|\D)(?:00359\s?|\+359\s?|0)?8[789]\d[\s\d]{5,}/;
const digits = (phone) => phone.replace(/\D/g, "").replace(/^00/, "");

export const CONTACT_NOTES = {
  email: { label: "Имейлът не е uas@caa.bg", test: ({ email }) => email !== "uas@caa.bg" },
  freemail: { label: "Имейлът е в безплатна поща (abv, gmail и др.)", test: ({ email }) => FREE_MAIL.test(email) },
  phone: { label: "Телефонът не е 02 937 1096", test: ({ phone }) => digits(phone) !== "35929371096" },
  mobile: { label: "Телефонът е мобилен", test: ({ phone }) => MOBILE.test(phone) },
  plus: { label: "Телефонът започва с +359, а не с обичайното 00359", test: ({ phone }) => phone.startsWith("+359") },
  malformed: { label: "Телефонът е непълен: липсва код или водеща нула", test: ({ phone }) => !/^[0+]/.test(phone) },
};

function withoutContact(authority) {
  if (authority.contactNotes) return authority; // Already cleaned by scripts/update.mjs.
  const { contactName, email, phone, ...rest } = authority;
  const contactNotes = Object.keys(CONTACT_NOTES).filter((id) => CONTACT_NOTES[id].test({ email, phone }));
  return { ...rest, contactNotes };
}

export const withoutContacts = (feature) => ({ ...feature, zoneAuthority: feature.zoneAuthority.map(withoutContact) });
