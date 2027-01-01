// Windows 11 edition entry point. The regular main process reads
// MMINE_EDITION (see electron/edition.cjs) and enables the Windows 11
// window styling, single-instance behaviour and optimized defaults.
process.env.MMINE_EDITION = 'win11';
require('./main.cjs');
