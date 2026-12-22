import mongoose from 'mongoose';

const deliverySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true, index: true },
  customerId: { type: String, default: null, index: true },
  truckId: { type: String, default: '', index: true },
  // Empty when the order is waiting on the customer for an ETA. Such deliveries
  // sit in the Pending list instead of a week on the board, and get a date the
  // moment one is agreed.
  date: { type: String, default: '', index: true },
  time: { type: String, default: '09:00 AM' },
  customerName: { type: String, required: true },
  address: { type: String, default: '' },
  salesRepName: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'scheduled', 'completed', 'delayed', 'cancelled'], default: 'pending' },
  notes: { type: String, default: '' },
  soNumber: { type: String, default: '' },
  invoiceNumber: { type: String, default: '' },
  routeNumber: { type: Number, default: 1 },
  // Indexed — every multi-branch read (scopeDeliveryQueryToLocations in
  // src/routes/deliveries.ts) filters on this field, including the location
  // picker on the Delivery Schedule board. Was unindexed until this was
  // added alongside that per-branch filter, meaning every one of those
  // queries did a full collection scan.
  location: { type: String, default: '', index: true },
  driver: { type: String, default: '' },

  // New Delivery Classification & 3rd Party Freight Fields
  // 'return' is material coming back to us rather than going out: either a
  // driver collects it (an ordinary stop in that driver's column) or the
  // customer brings it back themselves (no driver, so it shares the board's
  // Will Call column). src/utils/deliveryTypes.ts owns which is which — keep
  // this enum and DELIVERY_TYPES there in step.
  deliveryType: { type: String, enum: ['jobsite', 'transfer', 'will_call', 'return'], default: 'jobsite' },
  // Return-only. A driverless return with a date is ambiguous on its own — it
  // could be a customer drop-off (belongs in the Will Call column) or a
  // return nobody has assigned a driver to yet (still Pending). This flag is
  // the explicit answer; src/utils/deliveryTypes.ts's isCounterReturn reads
  // it rather than inferring the answer from whether a date happens to be
  // set, which used to silently move an unassigned return to Will Call the
  // moment someone picked a date.
  customerDropOff: { type: Boolean, default: false },
  // Indexed for the same reason as `location` above — a transfer's inbound
  // side is matched on this field in the same $or the location filter uses.
  transferDestination: { type: String, default: '', index: true },
  // Transfer-only. `date` is when it leaves `location`; this is the day it's
  // due at `transferDestination` — often a day or more later, and the date
  // the inbound line is derived onto the destination branch's own report
  // (see deriveFromSystem in src/routes/dailyReports.ts).
  expectedArrivalDate: { type: String, default: '' },
  // Set once the destination branch confirms the material actually arrived.
  // Lives on the ticket itself (not just on a report line) so it's a single
  // source of truth re-derived fresh on every report load.
  receivedAt: { type: Date, default: null },
  receivedBy: { type: String, default: '' },
  // Set when the receiving branch logged this transfer because the sending
  // branch never put it on the schedule (Log arrival, POST
  // /api/deliveries/arrivals; src/utils/transferArrival.ts). It stays the
  // sender's ticket; this only says who recorded it and where.
  arrivalLogged: {
    type: new mongoose.Schema({
      byName: { type: String, default: '' },
      byLocation: { type: String, default: '' },
      at: { type: Date, default: null }
    }, { _id: false }),
    default: null
  },
  // Who put this ticket on the schedule (set on create only; older tickets say ''). The "already
  // on the schedule" answer (src/utils/deliveryNumber.ts) names them.
  createdByName: { type: String, default: '' },
  // Shared its number with another ticket before the one-live-ticket rule (migration 0058); only Postgres sets it.
  numberLegacy: { type: Boolean, default: false },
  pickupInfo: { type: String, default: '' },
  carrierName: { type: String, default: '' },
  proNumber: { type: String, default: '' },
  freightFee: { type: Number, default: 0 },

  // How many slabs went out on this ticket. Feeds the Daily Work Report's
  // Slabs totals (see deriveFromSystem in src/routes/dailyReports.ts) instead
  // of those being retyped by hand.
  numberOfSlabs: { type: Number, min: 0, default: 0 },

  // Packing List File — the original the office uploads. Never overwritten by
  // signing: re-signing has to start from a clean copy, so the signed version
  // lives separately under pod.signedPdfUrl.
  packingListUrl: { type: String, default: '' },
  packingListFilename: { type: String, default: '' },
  packingListPublicId: { type: String, default: '' },

  // Proof of Delivery (ePOD) Digital Signatures & Photos
  pod: {
    signeeName: { type: String, default: '' },
    driverName: { type: String, default: '' },
    customerSignature: { type: String, default: '' },
    driverSignature: { type: String, default: '' },
    // Each pad stamps its own time when the pen lifts, so the certificate can
    // show when the customer signed and when the driver countersigned rather
    // than one shared submission time.
    customerSignedAt: { type: Date, default: null },
    driverSignedAt: { type: Date, default: null },
    signedAt: { type: Date, default: null },
    photos: [{ type: String }],
    notes: { type: String, default: '' },
    // Signed PDF = original packing list with signatures stamped on last page
    signedPdfUrl: { type: String, default: '' },
    signedPdfFilename: { type: String, default: '' },
    signedPdfPublicId: { type: String, default: '' },

    // Whether a real, complete proof exists. Derived server-side on every write
    // and never accepted from a client — the board's list projection strips the
    // signature fields, so this is what lets a card render an honest badge
    // without shipping signature data to every open board.
    verified: { type: Boolean, default: false, index: true },

    // Set when someone with clear_pod_signatures wipes a wrong signature. The
    // delivery stays 'completed' (the material did arrive); the card reads
    // "Awaiting re-sign" until a new signature replaces it.
    clearedAt: { type: Date, default: null },
    clearedBy: { type: String, default: '' },
    clearReason: { type: String, default: '' }
  }
}, {
  timestamps: true,
  // Any field a client sends but isn't declared above still gets saved and
  // persists forever — Mongoose won't strip it. Checked against the current
  // save payload (buildDeliveryPayload in src/utils/deliveryForm.js) and found
  // no actual drift today; this is flexibility left over from when the model
  // was actively growing new fields, not a currently-needed escape hatch.
  // Before flipping this to strict mode, audit every write path (the board's
  // full save, status/assignment/order/receive, POD capture) against the
  // schema above — this model has enough of them that an unverified flip
  // risks silently dropping a real field on save instead of erroring loudly.
  strict: false
});

const Delivery: mongoose.Model<mongoose.InferSchemaType<typeof deliverySchema>> = (mongoose.models.Delivery as mongoose.Model<mongoose.InferSchemaType<typeof deliverySchema>> | undefined) || mongoose.model('Delivery', deliverySchema);
export default Delivery;
