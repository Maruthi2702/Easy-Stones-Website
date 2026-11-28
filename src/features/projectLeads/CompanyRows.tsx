import { Phone, Mail, MapPin } from 'lucide-react';
import { STATUS_LABELS, contactName, formatPhone, formatDayShort, formatValue } from '../../utils/projectLeads';
import { projectsText, COMPANY_ROLE_CHIPS, type CompanyItem } from '../../utils/projectLeadCompanies';

/**
 * Multifamily Leads → Companies: one row per company across its projects. The row opens the company; Call and
 * Email are links beside it (never inside the row's button) so one tap reaches the person without opening anything.
 * A header row names the columns (the value and the date mean nothing without one).
 */
export default function CompanyRows({ items, openKey, onOpen }: { items: CompanyItem[]; openKey: string; onOpen: (key: string) => void }) {
  return (
    <>
      <div className="prj-cohead" aria-hidden="true">
        <span>Company</span>
        <span>Best contact</span>
        <span>Largest project</span>
        <span className="prj-cohead-gap" />
      </div>
      <ul className="prj-list prj-cos-list">
        {items.map((c) => {
          const person = contactName(c.contact);
          const place = [c.city, c.state].filter(Boolean).join(', ');
          const reach = !!(c.contact.phone || c.contact.email);
          return (
            <li key={c.key} className="prj-corow">
              <button type="button" className={`prj-row prj-row-co${openKey === c.key ? ' open' : ''}`} onClick={() => onOpen(c.key)}>
                <span className="prj-row-main">
                  <span className="prj-name">{c.name}</span>
                  <span className="prj-roles-line">
                    {c.roles.map((r) => <span key={r} className="prj-rolechip">{COMPANY_ROLE_CHIPS[r]}</span>)}
                  </span>
                  <span className="prj-sub prj-meta">
                    {place ? <span className="prj-meta-item"><MapPin size={12} aria-hidden="true" />{place}</span> : null}
                    <span className="prj-meta-item">{projectsText(c.projects)}</span>
                    {c.latestProject ? <span className="prj-meta-item prj-meta-latest">Latest: {c.latestProject}</span> : null}
                  </span>
                </span>
                <span className="prj-row-who">
                  {reach || person ? (
                    <span className="prj-who">
                      {person ? <span className="prj-who-name">{person}</span> : null}
                      {c.contact.phone ? <span className="prj-sub">{formatPhone(c.contact.phone)}</span> : null}
                      {c.contact.email ? <span className="prj-sub prj-sub-email">{c.contact.email}</span> : null}
                    </span>
                  ) : <span className="prj-muted">No phone or email listed</span>}
                </span>
                <span className="prj-row-end">
                  <span className="prj-value">{formatValue(c.topValue)}</span>
                  {c.status !== 'new' ? <span className={`prj-pill ${c.status}`}>{STATUS_LABELS[c.status]}</span> : null}
                  <span className="prj-sub">{c.assignedTo ? `With ${c.assignedTo}` : `Updated ${formatDayShort(c.lastUpdated)}`}</span>
                </span>
              </button>
              <span className="prj-co-quick">
                {c.contact.phone ? <a className="prj-quick" href={`tel:${c.contact.phone}`} aria-label={`Call ${c.name}`}><Phone size={17} aria-hidden="true" /></a> : <span className="prj-quick off" aria-hidden="true" />}
                {c.contact.email ? <a className="prj-quick" href={`mailto:${c.contact.email}`} aria-label={`Email ${c.name}`}><Mail size={17} aria-hidden="true" /></a> : <span className="prj-quick off" aria-hidden="true" />}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
