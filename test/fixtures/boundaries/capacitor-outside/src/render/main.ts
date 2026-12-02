// Reaches the native layer outside the seam: both lines below are violations.
export const direct = (window as unknown as { Capacitor?: unknown }).Capacitor;
export const indexed = (window as unknown as Record<string, unknown>)['Capacitor'];
