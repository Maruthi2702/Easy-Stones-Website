import type { Id } from './api.ts';
import type { DeliveryTicket } from './delivery.ts';

/**
 * Records as the screens receive them. Loose on purpose for now: the fields
 * named are the ones code reads, and anything else the API sends is allowed
 * through (`[key: string]: unknown`) until each screen that uses it is typed.
 */

/** A customer from /api/customers/dropdown or /list (see src/models/Customer.ts). */
export type CustomerRecord = {
  _id: Id;
  company?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  location?: string;
  [key: string]: unknown;
};

/** A staff member from /api/salesreps (see src/models/User.ts). */
export type StaffMember = {
  _id?: Id;
  id?: Id;
  name?: string;
  username?: string;
  displayName?: string;
  email?: string;
  role?: string;
  assignedLocations?: string[];
  [key: string]: unknown;
};

/** A location from /api/admin/locations (see src/models/Location.ts). */
export type LocationRecord = {
  _id?: Id;
  name: string;
  defaultSalesRep?: string;
  [key: string]: unknown;
};

/** A delivery ticket as /api/deliveries sends it (see src/types/delivery.ts). */
export type DeliveryRecord = DeliveryTicket;

/** A column on the delivery board: one driver (or 3rd party, Will Call). */
export type TruckColumn = {
  id: string;
  name: string;
  driver: string;
  color: string;
  username?: string;
  inactive?: boolean;
  /** Another branch's driver, drawn only for the incoming transfers on their truck (src/utils/deliveryColumns.ts `visitingColumns`). */
  visiting?: boolean;
  location?: string;
  isContract?: boolean;
};

/** The signed-in person, as AuthContext holds them (GET /api/user/me). */
export type CurrentUser = {
  _id?: Id;
  id?: Id;
  username?: string;
  name?: string;
  displayName?: string;
  role?: string;
  permissions?: string[];
  location?: string;
  assignedLocations?: string[];
  [key: string]: unknown;
};

/**
 * A record whose fields aren't typed yet — what the API sent, read field by
 * field. The one place `any` is allowed for records: each use is a spot to
 * tighten when its screen gets a real type.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = Record<string, any>;
