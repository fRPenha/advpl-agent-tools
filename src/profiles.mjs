import { accessSync, constants, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

export function profileArgs(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { profile: { type: 'string', multiple: true } },
  });
  if (values.profile && (values.profile.length !== 1 || !values.profile[0].trim())) {
    throw new Error('informe um único perfil com --profile <nome>');
  }
  return { profile: values.profile?.[0], positionals };
}

export function profileConfig(profile, registry) {
  const path = resolve(registry ?? 'advpl.profiles.json');
  let profiles;
  try { profiles = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw new Error('arquivo de perfis inválido ou inacessível (ADVPL_PROFILES)'); }
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) {
    throw new Error('o arquivo de perfis deve mapear nomes para caminhos de configuração');
  }
  if (!Object.hasOwn(profiles, profile)) throw new Error(`perfil "${profile}" não encontrado`);
  const file = profiles[profile];
  if (typeof file !== 'string' || !file.trim()) throw new Error('o perfil deve apontar para um arquivo de configuração');
  const config = resolve(dirname(path), file);
  try { accessSync(config, constants.R_OK); }
  catch { throw new Error(`configuração do perfil "${profile}" inacessível`); }
  return config;
}
