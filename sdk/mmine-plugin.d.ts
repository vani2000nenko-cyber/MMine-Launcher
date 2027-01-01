// MMine Launcher plugin SDK types.
//
// Reference this file from a plugin written in TypeScript or JavaScript
// (JSDoc) to get editor autocomplete for every available hook:
//
//   import type { MmimPluginModule } from '../../sdk/mmine-plugin';
//
// A plugin is a folder with manifest.json and an entry file (.ts or .js):
//
//   {
//     "id": "my-plugin",
//     "name": "My Plugin",
//     "version": "1.0.0",
//     "description": "Что делает плагин",
//     "entry": "index.ts"
//   }
//
// The entry exports activate(api) (and optionally deactivate(api)).
// Plugins run in the launcher main process and are trusted local code:
// install only plugins you trust.

export interface MmimPluginManifest {
  /** Unique plugin id: latin letters, digits, '-' and '_'. */
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  /** Entry file inside the plugin folder. Default: "index.js". */
  entry?: string;
}

/** Context passed to 'launch:before' handlers. */
export interface MmimLaunchContext {
  edition: string;
  version: string;
  loader: 'vanilla' | 'forge' | 'fabric' | 'neoforge';
  username: string;
  memory: number;
  accountMode?: string;
  server?: string;
  world?: string;
}

export interface MmimLaunchResult {
  ok: boolean;
  error?: string;
}

export type MmimPluginEvents = {
  /** Fired once after all plugins are loaded. */
  'app:ready': { edition: string; pluginsDir: string };
  /** Fired before a launch starts; handlers may inspect the context. */
  'launch:before': MmimLaunchContext;
  /** Fired after a launch attempt finishes (spawned or failed). */
  'launch:after': MmimLaunchResult & MmimLaunchContext;
  /** Fired after a mod is installed (full edition, Modrinth/CurseForge/optipacks). */
  'mod:installed': { fileName: string; source: string };
};

export type MmimEventName = keyof MmimPluginEvents;

export interface MmimPluginApi {
  /** This plugin's manifest. */
  readonly manifest: MmimPluginManifest;
  /** Plugin API version this host supports (currently 1). */
  readonly apiVersion: number;
  /** Absolute path of this plugin's folder. */
  readonly directory: string;
  /** Absolute path of the configured plugins folder. */
  readonly pluginsDir: string;
  /** Write a line to the launcher log with the plugin name prefix. */
  log(message: string): void;
  /** Show a short notification in the launcher window. */
  notify(title: string, text: string): void;
  /** Subscribe to a host event, e.g. api.on('launch:before', ctx => { ... }). */
  on<E extends MmimEventName>(event: E, handler: (payload: MmimPluginEvents[E]) => void | Promise<void>): void;
  on(event: string, handler: (payload: never) => void | Promise<void>): void;
  /** Remove this plugin's handler for an event. */
  off(event: MmimEventName | string): void;
}

export interface MmimPluginModule {
  activate(api: MmimPluginApi): void | Promise<void>;
  deactivate?(api: MmimPluginApi): void | Promise<void>;
}

/** Helper for type-checked plugin definitions. */
export declare function definePlugin(plugin: MmimPluginModule): MmimPluginModule;

declare const _default: MmimPluginModule;
export default _default;
