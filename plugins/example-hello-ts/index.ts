// Example MMine plugin in TypeScript. The launcher loads .ts entries
// directly (via jiti), so no build step or tsc is required for the user.
// For editor autocomplete, reference the SDK types:
//   import type { MmimPluginModule } from '../../sdk/mmine-plugin';
import type { MmimPluginModule } from '../../sdk/mmine-plugin';

const plugin: MmimPluginModule = {
  activate(api) {
    api.log('TypeScript-плагин загружен');
    api.on('launch:before', ctx => {
      api.notify('Плагин «Пример TS»', `${ctx.username} запускает ${ctx.loader} ${ctx.version}`);
    });
  },
  deactivate(api) {
    api.log('TypeScript-плагин остановлен');
  }
};

export default plugin;
