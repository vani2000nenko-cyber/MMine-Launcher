// Example MMine plugin in plain JavaScript.
// See ../../sdk/mmine-plugin.d.ts for all available hooks and events.
module.exports = {
  activate(api) {
    api.log('плагин загружен');
    api.on('launch:before', ctx => {
      api.log(`запуск ${ctx.loader} ${ctx.version} для игрока ${ctx.username}`);
      api.notify('Плагин «Пример»', `Запускаем ${ctx.loader} ${ctx.version} (${api.manifest.version})`);
    });
    api.on('launch:after', result => {
      if (!result.ok) api.notify('Плагин «Пример»', `Запуск не удался: ${result.error || 'неизвестная ошибка'}`);
    });
  },
  deactivate(api) {
    api.log('плагин остановлен');
  }
};
