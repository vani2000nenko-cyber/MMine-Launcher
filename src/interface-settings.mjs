export const DEFAULT_INTERFACE = Object.freeze({theme:'dark', accent:'green', density:'comfortable', reducedMotion:false});
export function normalizeInterface(value) {
  const settings = value && typeof value === 'object' ? value : {};
  return {
    theme: ['dark','light','system'].includes(settings.theme) ? settings.theme : DEFAULT_INTERFACE.theme,
    accent: ['green','blue','violet'].includes(settings.accent) ? settings.accent : DEFAULT_INTERFACE.accent,
    density: ['comfortable','compact'].includes(settings.density) ? settings.density : DEFAULT_INTERFACE.density,
    reducedMotion: typeof settings.reducedMotion === 'boolean' ? settings.reducedMotion : DEFAULT_INTERFACE.reducedMotion
  };
}
export function resolveTheme(theme, prefersDark) {
  return theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;
}
