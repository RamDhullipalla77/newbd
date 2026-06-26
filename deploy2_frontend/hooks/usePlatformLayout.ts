/**
 * Platform + breakpoint layout flags for Web / Native Tablet / Native Mobile.
 *
 * Uses BOTH Platform.OS and useBreakpoint() width:
 *   isNative = Platform.OS !== 'web'
 *   isMobile = isNative && width < 768
 *   isTablet = isNative && width >= 768
 *   isWeb    = Platform.OS === 'web'
 */
import { Platform } from 'react-native';
import { useBreakpoint } from './useBreakpoint';

export interface PlatformLayoutInfo {
    width: number;
    height: number;
    isNative: boolean;
    isWeb: boolean;
    isMobile: boolean;
    isTablet: boolean;
}

export function usePlatformLayout(): PlatformLayoutInfo {
    const { width, height } = useBreakpoint();
    const isNative = Platform.OS !== 'web';
    const isWeb = Platform.OS === 'web';
    const isMobile = isNative && width < 768;
    const isTablet = isNative && width >= 768;

    return { width, height, isNative, isWeb, isMobile, isTablet };
}
