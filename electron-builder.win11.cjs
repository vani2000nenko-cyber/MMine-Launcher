module.exports = {
  appId: 'com.mmine.launcher.win11',
  productName: 'MMine Launcher',
  extraMetadata: { main: 'electron/win11-main.cjs' },
  directories: { output: 'release-win11' },
  files: [
    'dist/**/*',
    'electron/**/*',
    'package.json'
  ],
  win: {
    target: ['portable'],
    artifactName: 'MMine-Launcher-Win11-${version}-portable-${arch}.${ext}'
  }
};
