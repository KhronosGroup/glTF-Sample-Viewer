// The width at which the menu stops covering the viewer and becomes a column
// beside it, so "not this" is what the menu-hiding behaviour means by mobile.
export const DESKTOP_QUERY = "(min-width: 40rem)";

export function isMobile() {
    return !window.matchMedia(DESKTOP_QUERY).matches;
}
