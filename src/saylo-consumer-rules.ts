import { readRepositoryText } from './repository-file-index.ts';
import type { Diagnostic } from './diagnostics.ts';

/** ADR 0096: registry packages replace provider checkouts without dropping completeness gates. */
export async function validateSayloConsumer(repositoryRoot: string, ruleId: string): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];
  for (const file of ['saylo.config.json', 'package.json']) {
    try {
      const value = JSON.parse(await readRepositoryText(repositoryRoot, file));
      if (file === 'saylo.config.json') {
        if (value.requireCompleteTranslations !== true || !Array.isArray(value.checkLocales) ||
            value.checkLocales.length === 0 || !value.checkLocales.includes(value.baseLocale) ||
            typeof value.typegen?.outFile !== 'string' || !value.typegen.outFile) {
          throw new Error('Saylo must declare complete translations, checked locales including the base locale, and generated types.');
        }
      } else {
        const packages = { ...value.dependencies, ...value.devDependencies };
        for (const name of ['core', 'typegen']) {
          const version = packages[`@0disoft/saylo-${name}`];
          if (typeof version !== 'string' || !/^[~^]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
            throw new Error('Saylo consumers must install core and typegen from the public registry.');
          }
        }
        if (Object.keys(packages).some(name => name.startsWith('@zdp/localization-'))) {
          throw new Error('Saylo consumers must remove legacy localization packages.');
        }
        const localizationCheck = value.scripts?.['check:localization'];
        if (typeof localizationCheck !== 'string' || !localizationCheck.trim()) {
          throw new Error('Saylo consumers must expose check:localization.');
        }
        if (ruleId === 'ZDP-APP-001' &&
            (typeof value.scripts.check !== 'string' || !value.scripts.check.includes('check:localization'))) {
          throw new Error('The app shell check script must run check:localization.');
        }
      }
    } catch (error) {
      diagnostics.push({ ruleId, severity: 'error', file, path: 'localization.saylo',
        message: error instanceof Error ? error.message : String(error) });
    }
  }
  return diagnostics;
}
