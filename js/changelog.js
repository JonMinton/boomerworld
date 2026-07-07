/**
 * Boomer World - In-game changelog
 * Abbreviated feature log shown in the What's New panel on the main menu.
 * The full log (rationale, prioritisation, playtest notes) lives in
 * FEATURES.md at the repo root — keep the two in sync.
 *
 * Newest entries first. `tag` renders as a small chip: 'new' | 'toggle' | 'fix'.
 */

export const CHANGELOG = [
    {
        date:  'Jul 2026',
        tag:   'new',
        title: 'Headshots',
        blurb: 'Direct hits to the head deal 1.4x damage — sighted sniper shots pay off.',
    },
    {
        date:  'Jul 2026',
        tag:   'new',
        title: 'Med-kit crates',
        blurb: 'Some parachute drops now heal +35 HP. The chute can still be shot off.',
    },
    {
        date:  'Jul 2026',
        tag:   'toggle',
        title: 'Meteor storms',
        blurb: 'Optional: warned meteor showers crater the ring mid-round. Off by default.',
    },
    {
        date:  'Jul 2026',
        tag:   'new',
        title: 'Grapple hook',
        blurb: 'F throws a hook; swing under radial gravity, hold W to reel in, F lets go.',
    },
    {
        date:  'Jul 2026',
        tag:   'new',
        title: 'Clamber',
        blurb: 'Jump at a wall to grip it for a beat; tap jump again to scale buildings.',
    },
    {
        date:  'Jul 2026',
        tag:   'toggle',
        title: 'Low-orbit gravity + jetpack',
        blurb: 'Optional: gravity fades aloft, shots fly Keplerian arcs, E toggles dig/jetpack.',
    },
];
