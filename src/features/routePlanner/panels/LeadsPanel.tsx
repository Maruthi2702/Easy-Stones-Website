import { useState } from 'react';
import { Loader2, MapPin, Phone, Search, UserPlus, X } from 'lucide-react';
import { LEAD_PIN_COLOR, nameOf, visitRecency } from '../helpers';
import { milesLabel } from '../customerList';
import { LEAD_PRESETS, leadMeta, leadRows, savedLeadsOf, telHref } from '../leadsPanelRules';
import type { LatLng, Lead, Pin } from '../types';
import SheetHandle from './SheetHandle';
import './LeadsPanel.css';

/**
 * "Find leads" — the one place leads live on a computer or tablet (the phone has its own sheet, LeadsPhone).
 * Search what the map shows, or tap a preset for one of the customer types; the results list is nearest-first
 * with Call and Save on every row and a "Customer" mark on places that already are one; the Saved tab lists the
 * customers saved as New Lead, one tap from the map. The search is useLeadSearch's, the same one the Tools
 * panel's "Leads in area" runs inside a drawn shape.
 */
export type LeadsPanelProps = {
    onClose: () => void;
    query: string;
    onQueryChange: (value: string) => void;
    /** Searches the map as it is on screen. */
    onSearch: (query: string) => Promise<unknown> | void;
    searching: boolean;
    results: Lead[];
    /** Where distances are measured from: you, or where the map last was. */
    from: LatLng | null;
    onSelectLead: (lead: Lead) => void;
    onSaveLead: (lead: Lead) => void;
    saving: boolean;
    canSave: boolean;
    error: string;
    /** Every customer on the map: the Saved tab is the ones saved as New Lead. */
    customers: Pin[];
    onSelectCustomer: (pin: Pin) => void;
    recent: string[];
    onRemoveRecent: (term: string) => void;
};

type Tab = 'results' | 'saved';

const LeadsPanel = ({
    onClose, query, onQueryChange, onSearch, searching, results, from, onSelectLead, onSaveLead, saving, canSave, error,
    customers, onSelectCustomer, recent, onRemoveRecent
}: LeadsPanelProps) => {
    const [tab, setTab] = useState<Tab>('results');
    // What was last asked, so an empty answer can say so.
    const [searched, setSearched] = useState('');
    const saved = savedLeadsOf(customers);
    const rows = leadRows(results, from);

    const run = async (term?: string) => {
        const q = (term ?? query).trim();
        if (!q || searching) return;
        if (term) onQueryChange(term);
        setTab('results');
        await onSearch(q);
        setSearched(q);
    };

    return (
        <div className="rpv2-panel" data-dialog="leads" data-sheet>
            <SheetHandle onClose={onClose} />
            <div className="rpv2-panel-head">
                <div className="rpv2-panel-head-top">
                    <Search size={16} />
                    <span className="rpv2-panel-head-title">Find leads</span>
                    <button type="button" className="rpv2-panel-close" onClick={onClose} aria-label="Close">
                        <X size={18} />
                    </button>
                </div>
            </div>

            <div className="rpv2-tools-body rpv2-lp-search">
                <div className="rpv2-lp-field">
                    <Search size={14} aria-hidden="true" />
                    <input
                        type="text"
                        className="no-capitalize"
                        placeholder="Business type, e.g. countertops"
                        value={query}
                        onChange={(e) => onQueryChange(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') run(); }}
                        aria-label="Search for new leads by business type"
                    />
                    {query && <button type="button" className="rpv2-lp-clear" onClick={() => onQueryChange('')} aria-label="Clear search text"><X size={13} /></button>}
                    <button type="button" className="rpv2-lp-go" onClick={() => run()} disabled={searching || !query.trim()} title="Search the area on the map">
                        {searching ? <Loader2 size={14} className="rpv2-lp-spin" /> : 'Search'}
                    </button>
                </div>
                <div className="rpv2-lp-presets" role="group" aria-label="Quick searches">
                    {LEAD_PRESETS.map(preset => (
                        <button key={preset.key} type="button" className="rpv2-lp-chip" disabled={searching} onClick={() => run(preset.query)} title={`Search for “${preset.query}”`}>
                            {preset.label}
                        </button>
                    ))}
                </div>
                {recent.length > 0 && (
                    <div className="rpv2-lp-recent">
                        {recent.map(term => (
                            <span key={term} className="rpv2-tools-leads-chip">
                                <button type="button" onClick={() => run(term)}>{term}</button>
                                <button type="button" onClick={() => onRemoveRecent(term)} aria-label={`Remove “${term}” from recent searches`}><X size={11} /></button>
                            </span>
                        ))}
                    </div>
                )}
                <p className="rpv2-tools-hint">Searches the area on the map, up to 20 places. Zoom in to look closer.</p>

                <div className="rpv2-tools-tabs" role="tablist">
                    <button type="button" role="tab" aria-selected={tab === 'results'} className={tab === 'results' ? 'is-on' : ''} onClick={() => setTab('results')}>
                        Results ({results.length})
                    </button>
                    <button type="button" role="tab" aria-selected={tab === 'saved'} className={tab === 'saved' ? 'is-on' : ''} onClick={() => setTab('saved')}>
                        Saved ({saved.length})
                    </button>
                </div>
            </div>

            {error && <p className="rpv2-lp-error" role="alert">{error}</p>}

            {tab === 'results' && (
                <div className="rpv2-panel-list rpv2-tools-list">
                    {rows.length === 0 && (
                        <p className="rpv2-panel-list-empty">
                            {searched ? `No “${searched}” found in this map area. Pan or zoom the map and search again.` : 'Search above, or tap a type, to find businesses on the map.'}
                        </p>
                    )}
                    {rows.map(({ lead, miles }) => {
                        const tel = telHref(lead.phone);
                        return (
                            <div key={lead.placeId} className="rpv2-panel-list-row">
                                <span className="rpv2-panel-list-dot" style={{ background: LEAD_PIN_COLOR }} aria-hidden="true" />
                                <div
                                    className="rpv2-panel-list-body"
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => onSelectLead(lead)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectLead(lead); } }}
                                >
                                    <span className="rpv2-panel-list-name">{lead.name}</span>
                                    <span className="rpv2-panel-list-meta">{[miles !== null ? milesLabel(miles) : '', leadMeta(lead)].filter(Boolean).join(' · ')}</span>
                                </div>
                                {lead.customerId && <span className="rpv2-lead-customer" title={`Already a customer: ${lead.customerName || lead.name}`}>Customer</span>}
                                {tel && (
                                    <a className="rpv2-panel-icon-btn" href={tel} title={`Call ${lead.phone}`} aria-label={`Call ${lead.name}`}>
                                        <Phone size={15} />
                                    </a>
                                )}
                                {canSave && !lead.customerId && (
                                    <button type="button" className="rpv2-panel-icon-btn" onClick={() => onSaveLead(lead)} disabled={saving} title="Save as lead" aria-label={`Save ${lead.name} as a lead`}>
                                        <UserPlus size={15} />
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {tab === 'saved' && (
                <div className="rpv2-panel-list rpv2-tools-list">
                    {saved.length === 0 && <p className="rpv2-panel-list-empty">No saved leads yet. Save a result and it shows here, and on the map as a customer.</p>}
                    {saved.map(pin => {
                        const recency = visitRecency(pin.lastVisitAt);
                        return (
                            <div key={pin._id} className="rpv2-panel-list-row">
                                <span className="rpv2-panel-list-dot" style={{ background: LEAD_PIN_COLOR }} aria-hidden="true" />
                                <div
                                    className="rpv2-panel-list-body"
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => onSelectCustomer(pin)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectCustomer(pin); } }}
                                >
                                    <span className="rpv2-panel-list-name">{nameOf(pin)}</span>
                                    <span className="rpv2-panel-list-meta">{[pin.city, recency.key === 'never' ? 'Not visited yet' : recency.label].filter(Boolean).join(' · ')}</span>
                                </div>
                                <button type="button" className="rpv2-panel-icon-btn" onClick={() => onSelectCustomer(pin)} title="Show on the map" aria-label={`Show ${nameOf(pin)} on the map`}>
                                    <MapPin size={15} />
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default LeadsPanel;
