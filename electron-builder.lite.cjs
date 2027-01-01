module.exports={
  appId:'com.mmine.launcher.lite',productName:'MMine Launcher Lite',
  extraMetadata:{main:'electron/lite-main.cjs'},
  directories:{output:'release-lite'},
  files:['dist-lite/**/*','electron/lite-main.cjs','electron/lite-preload.cjs','electron/lite-versions.cjs','electron/instances.cjs','electron/forge.cjs','electron/loaders.cjs','electron/offline-auth.cjs','electron/instance-safety.cjs','electron/lite-mods.cjs','electron/performance.cjs','electron/preflight.cjs','electron/crash-diagnostics.cjs','electron/server-status.cjs','electron/cache-maintenance.cjs','electron/lite-share.cjs','electron/lite-maintenance.cjs','electron/lite-integrity.cjs','electron/modrinth.cjs','electron/optipacks.cjs','electron/curseforge.cjs','package.json','!node_modules/react/**/*','!node_modules/react-dom/**/*','!node_modules/lucide-react/**/*','!node_modules/@azure/**/*','!node_modules/@xmcl/user/**/*'],
  win:{target:['portable'],artifactName:'MMine-Launcher-Lite-${version}-portable-${arch}.${ext}'}
};
