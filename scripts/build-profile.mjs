import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const publicConfig = JSON.parse(readFileSync(new URL('../config/public-unpacked.json', import.meta.url)));
export function buildProfile(value = process.env.SHIYE_BUILD_PROFILE || 'default') {
  if (!['default', 'public-unpacked-pb1'].includes(value)) throw new Error('Unknown SHIYE_BUILD_PROFILE');
  const enabled = value === 'public-unpacked-pb1';
  const hash = createHash('sha256').update(Buffer.from(publicConfig.key, 'base64')).digest('hex').slice(0, 32);
  const id = [...hash].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
  if (id !== publicConfig.extensionId || publicConfig.apiOrigin !== 'https://shiye.app' || publicConfig.websiteApiBase !== '/api/v1') throw new Error('Invalid public package identity/config');
  return {name: value, enabled, suffix: enabled ? '-public-unpacked-pb1' : '', output: enabled ? 'dist-pb1' : 'dist', ...publicConfig, profile: value};
}
