import { Platform, ViewStyle, TextStyle, ImageStyle } from 'react-native';

type AnyStyle = ViewStyle | TextStyle | ImageStyle;

/** Cross-platform shadow: `boxShadow` on web, `shadow*` on native. */
export function shadow(
    color: string,
    offset: { width: number; height: number },
    opacity: number,
    radius: number,
    elevation = 4,
): ViewStyle {
    if (Platform.OS === 'web') {
        const hex = color.replace('#', '');
        const r = parseInt(hex.substring(0, 2), 16) || 0;
        const g = parseInt(hex.substring(2, 4), 16) || 0;
        const b = parseInt(hex.substring(4, 6), 16) || 0;
        return {
            boxShadow: `${offset.width}px ${offset.height}px ${radius}px rgba(${r}, ${g}, ${b}, ${opacity})`,
        };
    }
    return {
        shadowColor: color,
        shadowOffset: offset,
        shadowOpacity: opacity,
        shadowRadius: radius,
        elevation,
    };
}

/** Convert legacy shadow* fields to platform-appropriate styles (for StyleSheet objects). */
export function convertShadowStyle<T extends ViewStyle>(style: T): T {
    if (!style || Platform.OS !== 'web') return style;
    const s = style as ViewStyle & {
        shadowColor?: string;
        shadowOffset?: { width: number; height: number };
        shadowOpacity?: number;
        shadowRadius?: number;
        elevation?: number;
    };
    if (!s.shadowColor || !s.shadowOffset) return style;

    const { shadowColor, shadowOffset, shadowOpacity = 0.1, shadowRadius = 8, elevation, ...rest } = s;
    return {
        ...rest,
        ...shadow(shadowColor, shadowOffset, shadowOpacity, shadowRadius, elevation),
    } as T;
}

/** Deep-convert all styles in a StyleSheet definition object for web. */
export function convertShadowStyles<T extends Record<string, AnyStyle>>(styles: T): T {
    if (Platform.OS !== 'web') return styles;
    const out = {} as T;
    for (const key of Object.keys(styles) as (keyof T)[]) {
        out[key] = convertShadowStyle(styles[key] as ViewStyle) as T[keyof T];
    }
    return out;
}
