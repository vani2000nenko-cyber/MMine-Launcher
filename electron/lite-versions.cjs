function isLiteVersion(version) {
  if (typeof version !== 'string') return false;
  const match = /^(\d{1,3})\.(\d{1,3})(?:\.(\d{1,3}))?$/.exec(version);
  return !!match && (Number(match[1]) > 1 || (Number(match[1]) === 1 && Number(match[2]) >= 7));
}
function filterLiteReleases(versions) {
  return Array.isArray(versions) ? versions.filter(v => v && v.type === 'release' && isLiteVersion(v.id)).map(v => v.id) : [];
}
function needsMemoryWarning(version,memory) {
  const match = /^(\d{1,3})\.(\d{1,3})(?:\.\d{1,3})?$/.exec(typeof version==='string'?version:'');
  return !!match && (Number(match[1])>1||(Number(match[1])===1&&Number(match[2])>=18)) && Number(memory)<2;
}
// Built-in offline version list for Lite: the lightweight edition never
// contacts the network, so it cannot refresh the Mojang manifest.
const LITE_FALLBACK_VERSIONS = ['1.21.4','1.21.1','1.20.1','1.19.4','1.18.2','1.16.5','1.12.2','1.8.9','1.7.10'];
module.exports = {isLiteVersion,filterLiteReleases,needsMemoryWarning,LITE_FALLBACK_VERSIONS};
