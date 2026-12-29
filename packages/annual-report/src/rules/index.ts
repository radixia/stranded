import type { RuleSet } from '../engine.ts';
import { xbrlCore } from './xbrl-core.ts';
import { accounting } from './accounting.ts';
export const RULE_SETS: RuleSet[] = [xbrlCore, accounting];
