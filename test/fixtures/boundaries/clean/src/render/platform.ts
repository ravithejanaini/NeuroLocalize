// The one file in src/ that may name the native layer.
type Native = { Capacitor?: { getPlatform(): string } };

export const kind = (win: object): string => (win as Native).Capacitor?.getPlatform() ?? 'web';
