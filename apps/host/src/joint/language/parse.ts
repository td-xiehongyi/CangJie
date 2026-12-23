import type {LanguagePlan,LabCatalog} from '@website-verification/contracts/joint';
import {bindBusinessIR} from './bind.js';
import {languageSource,parseBusinessText} from './chinese.js';

/** Compatibility entry point for existing local callers and historical plans. */
export function understand(input:unknown,catalog:LabCatalog):LanguagePlan{
  const source=languageSource(input);
  return bindBusinessIR(parseBusinessText(source),source,catalog);
}
