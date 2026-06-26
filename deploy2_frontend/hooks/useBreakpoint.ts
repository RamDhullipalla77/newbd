/**
 * useBreakpoint — reactive responsive helper for React Native (web + native).
 *
 * Returns the current window width/height plus boolean flags for the
 * standard breakpoints used across the app:
 *   - mobile:        < 768px
 *   - tablet:        768–1024px
 *   - desktop:       1025–1440px
 *   - largeDesktop:  > 1440px
 *
 * The hook re-runs on window resize via `useWindowDimensions`, so any
 * component that consumes it will automatically re-render when the user
 * resizes the browser window. Use this instead of `Dimensions.get('window')`
 * at module scope — that pattern is read once at import time and never
 * updates.
 *
 * Recommended usage:
 *   const { isMobile, isTablet, isDesktop } = useBreakpoint();
 *   <View style={[styles.panels, { flexDirection: isMobile ? 'column' : 'row' }]}>
 */
import { useWindowDimensions } from 'react-native';

export type Breakpoint = 'mobile' | 'tablet' | 'desktop' | 'largeDesktop';

export const BREAKPOINTS = {
    mobile: 768,
    tablet: 1024,
    desktop: 1440,
} as const;

export interface BreakpointInfo {
    width: number;
    height: number;
    bp: Breakpoint;
    isMobile: boolean;
    isTablet: boolean;
    isDesktop: boolean;
    isLargeDesktop: boolean;
    /** True for tablet and above (≥768px). Convenience for "stack vs row" decisions. */
    isAtLeastTablet: boolean;
    /** True for desktop and above (≥1025px). */
    isAtLeastDesktop: boolean;
}

export function useBreakpoint(): BreakpointInfo {
    const { width, height } = useWindowDimensions();
    const isMobile = width < BREAKPOINTS.mobile;
    const isTablet = width >= BREAKPOINTS.mobile && width <= BREAKPOINTS.tablet;
    const isDesktop = width > BREAKPOINTS.tablet && width <= BREAKPOINTS.desktop;
    const isLargeDesktop = width > BREAKPOINTS.desktop;

    let bp: Breakpoint = 'mobile';
    if (isLargeDesktop) bp = 'largeDesktop';
    else if (isDesktop) bp = 'desktop';
    else if (isTablet) bp = 'tablet';

    return {
        width,
        height,
        bp,
        isMobile,
        isTablet,
        isDesktop,
        isLargeDesktop,
        isAtLeastTablet: !isMobile,
        isAtLeastDesktop: isDesktop || isLargeDesktop,
    };
}

/**
 * Pick a value based on the current breakpoint. Falls back to the next
 * defined value below if the exact breakpoint isn't specified.
 *
 *   const padding = pickByBreakpoint(bp, { mobile: 12, desktop: 24 });
 */
export function pickByBreakpoint<T>(
    bp: Breakpoint,
    values: Partial<Record<Breakpoint, T>> & { mobile: T },
): T {
    const order: Breakpoint[] = ['largeDesktop', 'desktop', 'tablet', 'mobile'];
    const startIdx = order.indexOf(bp);
    for (let i = startIdx; i < order.length; i++) {
        const v = values[order[i]];
        if (v !== undefined) return v;
    }
    return values.mobile;
}
