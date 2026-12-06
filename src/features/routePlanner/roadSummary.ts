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

const ONE_MINUTE = 60_000;

/** One hop's driving time as the day counts it: nothing when already there, otherwise at least the floor. */
const hopMinutes = (leg: RoadLeg) => (leg.miles > ALREADY_THERE_MILES ? Math.max(MINIMUM_HOP_MINUTES, Math.ceil(leg.minutes)) : 0);

/**
 * The day's stops re-timed by road: the same stops, order, start time and minutes at each stop, but each arrival
 * follows Google's drive time for the hop into it, and each stop's miles are the road miles. These are the times
 * "Put these stops on <day>" books, so what the rep sees on Order is what lands on the calendar. The legs must
 * line up with the stops exactly as for roadSummary; anything else (no answer yet, a stop with no time) hands
 * back the same array, still on straight-line figures. The finish equals roadSummary's `endsAt`.
 */
export function roadDay(day: DayStop[], legs: RoadLeg[] | null, hasStart: boolean): DayStop[] {
    if (!legs || day.length === 0) return day;
    if (legs.length !== (hasStart ? day.length : day.length - 1)) return day;
    const first = new Date(day[0].startTime).getTime();
    if (Number.isNaN(first)) return day;
    if (day.some(stop => Number.isNaN(new Date(stop.endTime).getTime()))) return day;

    // The day's clock started before the first drive; lay it out again from there.
    let cursor = first - (day[0].driveMinutes ?? 0) * ONE_MINUTE;
    return day.map((stop, index) => {
        const leg = hasStart ? legs[index] : index === 0 ? null : legs[index - 1];
        const travel = leg ? hopMinutes(leg) : 0;
        const stay = new Date(stop.endTime).getTime() - new Date(stop.startTime).getTime();
        cursor += travel * ONE_MINUTE;
        const arrive = cursor;
        cursor += stay;
        return {
            ...stop,
            startTime: localISO(new Date(arrive)),
            endTime: localISO(new Date(cursor)),
            driveMinutes: travel,
            milesFromPrevious: Math.round((leg?.miles ?? 0) * 10) / 10
        };
    });
}
