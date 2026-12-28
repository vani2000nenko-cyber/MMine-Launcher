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
module.exports = {isLiteVersion,filterLiteReleases,needsMemoryWarning};
