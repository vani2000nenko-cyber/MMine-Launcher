module.exports={
  appId:'com.mmine.launcher.lite',productName:'MMine Launcher Lite',
  extraMetadata:{main:'electron/lite-main.cjs'},
  directories:{output:'release-lite'},
  files:['dist-lite/**/*','electron/lite-main.cjs','electron/lite-preload.cjs','electron/lite-versions.cjs','electron/instances.cjs','electron/forge.cjs','electron/loaders.cjs','electron/offline-auth.cjs','package.json','!node_modules/react/**/*','!node_modules/react-dom/**/*','!node_modules/lucide-react/**/*','!node_modules/@azure/**/*','!node_modules/@xmcl/user/**/*'],
  win:{target:['portable'],artifactName:'MMine-Launcher-Lite-${version}-portable-${arch}.${ext}'}
};
