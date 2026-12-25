export const channels = ['dev', 'beta', 'stable'];
export const lists = ['manifest.json', 'components.txt', 'components.sig', 'install.sh', 'install.sig'];
export const themeFiles = { 'theme.js': 'jsSha', 'user.css': 'cssSha' };
export const macFiles = {
  command: 'tess-command.sh',
  doctor: 'tess-doctor.sh',
  installer: 'tess-installer.sh',
  invite: 'tess-invite',
  mini: 'tess-mini.zip',
  patcher: 'tess-patcher-macos-universal.tar.gz',
  theme: 'tess-theme.tar.gz',
  uninstall: 'tess-uninstall.sh',
  updater: 'tess-updater.sh',
  wake: 'tess-wake.sh',
};
export const validHash = (hash) => /^[a-f0-9]{64}$/.test(hash);
