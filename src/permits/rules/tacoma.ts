import type { Loose } from '../../types/records.ts';
/**
 * City of Tacoma (Pierce County) — the permit layer the city publishes on its
 * open data hub, copied daily from its Accela system (2026-10-22). No login.
 * The layer gives one row per permit (numbers don't repeat), with an
 * **applicant name** (a homeowner, a contractor or a solar company — it
 * doesn't say which) and no phone or email.
 * Reader: src/permits/sources/tacoma.ts.
 *
 * Tacoma's types are broad: "Building · Residential · Alteration" is
 * remodels, solar panels, windows and siding alike, so by the rule for broad
 * types it's filed as Other building, never guessed from the description.
 * "New Building" is a new building (a house, a backyard cottage). Mechanical,
 * plumbing, fire protection and demolitions are trades, not leads, and so is
 * everything that isn't a Building permit (utility, right-of-way, site, signs).
 * The layer's dates are calendar days stored as midnight UTC, so they're read as UTC.
 *
 * 2026-12-20: the city moved the layer to the service "Accela_Permit_Data_(Tacoma)_DEV" (the old
 * address answered "Invalid URL" and every pull failed) and its id field is now `OBJECTID`. Same
 * columns, 95k rows, current to the day. The "_DEV" is the city's own name for it: if it vanishes
 * again, list the account's services (services3.arcgis.com/SCwJH1pD8WSn5T5y) for the new name.
 */
import { key, typeMap, typeSet, cleanText, dayOf, money, count, isFinalOnly, tidyContacts } from '../common.ts';

export const TACOMA_LAYER = 'https://services3.arcgis.com/SCwJH1pD8WSn5T5y/arcgis/rest/services/Accela_Permit_Data_(Tacoma)_DEV/FeatureServer/0';
export const TACOMA_FIELDS = Object.freeze([
  'OBJECTID', 'permit_number', 'permit_type', 'permit_subtype', 'permit_category', 'current_status', 'application_date',
  'issued_date', 'applicant_name', 'address_line_1', 'zip', 'description', 'parcel_number', 'valuation', 'housing_units', 'link'
]);
export const TACOMA_PERMIT_TYPE = 'Building';
export const TACOMA_PORTAL = 'https://aca-prod.accela.com/TACOMA/Default.aspx';

/** subtype | category */
const TYPES = typeMap([
  [['Residential', 'New Building'], 'new_home'],
  [['Residential', 'Alteration'], 'building_other'],
  [['Commercial', 'New Building'], 'commercial_new'],
  [['Commercial', 'Alteration'], 'building_other']
]);
/** Trades and demolitions: deliberately not leads. */
const SKIPPED = typeSet([
  ['Residential', 'Mechanical'], ['Residential', 'Plumbing'], ['Residential', 'Fire Protection'], ['Residential', 'Demolition'],
  ['Commercial', 'Mechanical'], ['Commercial', 'Plumbing'], ['Commercial', 'Fire Protection'], ['Commercial', 'Demolition'],
  ['Mechanical', 'NA'], ['Plumbing', 'NA']
]);

const categoryFor = (subtype: string, category = '') => TYPES.get(key(subtype, category)) || null;

/** The link has an HTML-escaped "&". */
const unescapeLink = (url: string) => cleanText(url).replace(/&amp;/g, '&');

/** A Tacoma permit from one feature's attributes. */
export function tacomaPermit(attrs: Loose) {
  const description = cleanText(attrs.description);
  return {
    source: 'tacoma',
    permitNumber: cleanText(attrs.permit_number),
    externalId: attrs.OBJECTID === null || attrs.OBJECTID === undefined ? '' : String(attrs.OBJECTID),
    category: categoryFor(attrs.permit_subtype, attrs.permit_category),
    type: cleanText(attrs.permit_subtype),
    subtype: cleanText(attrs.permit_category),
    status: cleanText(attrs.current_status),
    appliedOn: dayOf(attrs.application_date),
    issuedOn: dayOf(attrs.issued_date),
    finaledOn: null,
    expiresOn: null,
    address: cleanText(attrs.address_line_1),
    city: 'Tacoma',
    zip: cleanText(attrs.zip),
    parcel: cleanText(attrs.parcel_number),
    projectName: '',
    description,
    valuation: money(attrs.valuation),
    sqft: 0,
    units: count(attrs.housing_units),
    contacts: tidyContacts([{ role: 'Applicant', company: attrs.applicant_name }]),
    sourceUrl: unescapeLink(attrs.link),
    finalOnly: isFinalOnly(description)
  };
}

export default {
  id: 'tacoma',
  label: 'Tacoma',
  long: 'City of Tacoma',
  contactsNote: 'The applicant’s name (the city doesn’t publish phone or email)',
  issuer: 'City of Tacoma permit',
  county: 'pierce',
  checkHow: 'a second read of the city’s permit layer',
  siteLabel: 'Open on the city’s permit site',
  typeOf: (row: Loose) => [cleanText(row.permit_subtype), cleanText(row.permit_category)],
  categoryFor,
  isUnsorted: (type: string, subtype = '') => ['Residential', 'Commercial'].includes(cleanText(type)) && !categoryFor(type, subtype) && !SKIPPED.has(key(type, subtype)),
  typeLabel: (type: string, subtype = '') => ['Building', type, subtype].map((p) => String(p || '').trim()).filter((p) => p && p !== 'NA').join(' · '),
  issuedDayOf: (row: Loose) => dayOf(row.issued_date),
  numberOf: (row: Loose) => cleanText(row.permit_number),
  toPermit: (row: Loose) => tacomaPermit(row),
  emptyError: (since: string) => `Tacoma’s permit layer has no building permits issued since ${since} — the city’s copy may have stopped updating`
};
