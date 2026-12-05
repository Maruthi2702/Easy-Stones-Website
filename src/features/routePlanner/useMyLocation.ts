import { useState, useEffect } from 'react';
import type { MutableRefObject } from 'react';
import { readLastPosition, rememberPosition, forgetLocationOk, locationWasRefused, locationPermission, shouldAutoLocate, locationErrorMessage } from '../../utils/geolocationAccess';
import { Capacitor } from '@capacitor/core';
import { milesBetween } from '../../utils/routePlan';
import type { LatLng } from './types';

export type MyLocationDeps = {
    mapRef: MutableRefObject<google.maps.Map | null>;
    /** This page is the one on screen (the GPS is only read while it is). */
    isActive: boolean;
    setError: (message: string) => void;
};

/**
 * Where the rep is. Shown as soon as the map opens (src/utils/geolocationAccess.ts):
 * the map opens on the last known spot and asks for the position once — the
 * browser's own prompt the first time — then follows it quietly. A refusal is
 * remembered (no asking on every visit); a tap on Locate asks again.
 */
export function useMyLocation({ mapRef, isActive, setError }: MyLocationDeps) {
    const [origin, setOrigin] = useState<LatLng | null>(null);
    const [myPosition, setMyPosition] = useState<LatLng | null>(null);

    const [lastKnownPosition] = useState(() => readLastPosition());
    const [autoLocate, setAutoLocate] = useState(false);
    useEffect(() => {
        let gone = false;
        let status: PermissionStatus | null = null;
        (async () => {
            const state = await locationPermission();
            if (gone) return;
            if (shouldAutoLocate(state, locationWasRefused())) setAutoLocate(true);
            try {
                // Allowed or switched off in the browser's settings while this is open.
                status = await navigator.permissions.query({ name: 'geolocation' });
                status.onchange = () => setAutoLocate(status!.state === 'granted');
            } catch { /* a browser that can't say: the first branch above decided */ }
        })();
        return () => { gone = true; if (status) status.onchange = null; };
    }, []);

    // The blue "You" dot on the map (see MapCanvas) — kept separate from
    // `origin` on purpose. `origin` anchors route planning/the Directions
    // request above and the map's initial centring, so it only updates once
    // per session (or on an explicit "locate me" click) — a rep panning
    // around to look at other stops shouldn't have the camera yanked back,
    // and the Directions API shouldn't get re-billed every time the phone
    // reports a new fix. This polls for the device's live position instead,
    // purely for display, so the dot itself still moves with the rep while
    // they drive — but only while this screen is the one showing and the tab
    // is visible, so a screen left in the background isn't reading the GPS.
    //
    // Deliberately setInterval + getCurrentPosition rather than
    // watchPosition: this app installs as a PWA (see vite.config.ts), and
    // Mobile Safari has a long-standing bug where watchPosition quietly
    // stops delivering updates after the screen locks or the app
    // backgrounds even briefly in standalone mode — it fires once and then
    // never again until the page is reloaded, which is exactly the "frozen
    // dot" this effect exists to fix. Re-polling on a plain timer sidesteps
    // that instead of depending on it.
    useEffect(() => {
        if (!autoLocate || !isActive || !navigator.geolocation) return undefined;
        // The first read is precise (it becomes the day's starting point); the ones after it only keep the dot about right.
        let first = true;
        const poll = () => {
            if (document.visibilityState === 'hidden') return;
            const precise = first;
            first = false;
            navigator.geolocation.getCurrentPosition(
                // A fresh object every poll re-rendered the whole map even when
                // the rep hadn't moved; only a move of ~20 m or more updates it.
                (pos) => {
                    const next: LatLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
                    rememberPosition(next);
                    setOrigin(prev => prev || next);
                    setMyPosition((prev) => (prev && milesBetween(prev, next) < 0.0125 ? prev : next));
                },
                (err) => {
                    // Refused (code 1): stop trying until Locate is tapped again.
                    if (err?.code === 1) { forgetLocationOk(); setAutoLocate(false); }
                },
                // Keeping the GPS chip at full power every few seconds drains a phone driving between
                // stops, and the dot only needs to be about right. Locate (below) still asks for a precise fix.
                precise ? { enableHighAccuracy: true, timeout: 8000 } : { enableHighAccuracy: false, timeout: 10000, maximumAge: 20000 }
            );
        };
        poll();
        const intervalId = setInterval(poll, 30000);
        document.addEventListener('visibilitychange', poll);
        return () => {
            clearInterval(intervalId);
            document.removeEventListener('visibilitychange', poll);
        };
    }, [autoLocate, isActive]);

    // A tap on Locate answers at once with where the dot already is, then takes a
    // fresh fix to correct it. The fresh read is tried at full accuracy for 15 s and,
    // if the phone can't manage that (indoors, a slow GPS start), once more at
    // normal accuracy accepting a fix up to a minute old — a refusal (code 1) is
    // the only thing that says "switched off".
    const goToMyLocation = () => {
        if (!navigator.geolocation) {
            setError('This browser cannot report a location.');
            return;
        }
        const panTo = (here: LatLng) => {
            if (!mapRef.current) return;
            mapRef.current.panTo(here);
            mapRef.current.setZoom(12);
        };
        const showing = myPosition;
        if (showing) panTo(showing);
        const arrived = (pos: GeolocationPosition) => {
            const here: LatLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            rememberPosition(here);
            setAutoLocate(true); // allowed now: follow quietly from here on
            setOrigin(here);
            setMyPosition(here);
            panTo(here);
        };
        const failed = (err: GeolocationPositionError | undefined) => {
            if (err?.code === 1) forgetLocationOk();
            // The dot is already there and the map went to it: nothing to complain about.
            if (!showing || err?.code === 1) setError(locationErrorMessage(err?.code, Capacitor.isNativePlatform()));
        };
        navigator.geolocation.getCurrentPosition(
            arrived,
            (err) => {
                if (err?.code === 1) { failed(err); return; }
                navigator.geolocation.getCurrentPosition(arrived, failed, { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
            },
            { enableHighAccuracy: true, timeout: 15000 }
        );
    };

    return { origin, setOrigin, myPosition, lastKnownPosition, goToMyLocation };
}
