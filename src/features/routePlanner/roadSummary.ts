import { localISO } from '../../utils/routePlan';
import type { RoadLeg } from './map/routeLine';
import type { DayStop, DaySummary } from './types';

/**
 * The day summary by road. `daySummary` (utils/routePlan) works from straight lines and a road factor,
 * which is right for choosing and ordering stops but only an estimate for what the rep is told. Once
 * Google's Routes API has answered for the stops (the same call that draws the route line) its road
 * distance and drive time replace the miles, the driving time and the finishing time.
 *
 * `legs` is one entry per hop in the order asked: with a start point (your location) hop i leads to
 * stop i; with none the day begins at the first stop, so hop i leads to stop i + 1 and the first stop
 * has no hop. Anything that doesn't line up — no answer yet, a different number of hops than stops —
 * leaves the straight-line summary alone, so the screen never mixes the two.
 */

/** A hop shorter than this is "already there"; any other counts at least this long for parking and finding the door (the same floor `driveMinutes` uses). */
const ALREADY_THERE_MILES = 0.05;
const MINIMUM_HOP_MINUTES = 5;

export function roadSummary(summary: DaySummary, day: DayStop[], legs: RoadLeg[] | null, hasStart: boolean): DaySummary {
    if (!legs || day.length === 0 || summary.endsAt === null) return summary;
    if (legs.length !== (hasStart ? day.length : day.length - 1)) return summary;

    const miles = legs.reduce((sum, leg) => sum + leg.miles, 0);
    const drivingMinutes = legs.reduce(
        (sum, leg) => sum + (leg.miles > ALREADY_THERE_MILES ? Math.max(MINIMUM_HOP_MINUTES, Math.ceil(leg.minutes)) : 0), 0
    );

    // The stops' own times were laid out with the straight-line drive; moving the end by the difference keeps the start time and the minutes at each stop.
    const end = new Date(summary.endsAt);
    end.setMinutes(end.getMinutes() + (drivingMinutes - summary.drivingMinutes));
    return { ...summary, miles: Math.round(miles * 10) / 10, drivingMinutes, endsAt: localISO(end), road: true };
}
