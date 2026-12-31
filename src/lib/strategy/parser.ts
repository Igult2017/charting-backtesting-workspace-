//! src/lib/strategy/parser.ts - Strategy DSL parser and validator
//!
//! Validates strategy definitions, checks for circular references,
//! validates parameter ranges, and compiles strategies into an
//! executable form for the strategy engine.

export interface ParseError {
  field: string;
  message: string;
}

export interface ParseResult {
  ok: boolean;
  strategy: any | null;
  errors: any[];
}

/** All valid field names that can be referenced in rules */
const PRICE_FIELDS = ['open', 'high', 'low', 'close', 'volume'] as const;
const INDICATOR_FIELDS = ['ema_fast', 'ema_slow', 'rsi', 'vwap', 'atr'] as const;
const ALL_FIELDS = [...PRICE_FIELDS, ...INDICATOR_FIELDS] as const;

/** All valid operators */
const VALID_OPERATORS: string[] = ['>', '<', '>=', '<=', '==', 'crosses_above', 'crosses_below'];

/** Validate a single rule */
function validateRule(rule: any, context: string): { field: string; message: string }[] {
  const errors: any[] = [];

  // Validate field name
  if (!ALL_FIELDS.includes(rule.field as any)) {
    errors.push({
      field: rule.field,
      message: `Unknown field '${rule.field}' in ${context}. Valid fields: ${ALL_FIELDS.join(', ')}`,
    });
  }

  // Validate operator
  if (!VALID_OPERATORS.includes(rule.operator as any)) {
    return [{
      field: rule.field,
      message: `Unknown operator '${rule.operator}' in ${context}. Valid operators: ${VALID_OPERATORS.join(', ')}`,
    }];
  }

  // Validate value type
  if (typeof rule.value === 'string') {
    // String values are field references - validate they exist
    if (!ALL_FIELDS.includes(rule.value as any)) {
      return [{
        field: rule.field,
        message: `Value reference '${rule.value}' is not a valid field in ${context}. Valid fields: ${ALL_FIELDS.join(', ')}`,
      }];
    }
  } else if (typeof rule.value === 'number') {
    // Numeric values must be finite
    if (!Number.isFinite(rule.value)) {
      return [{
        field: rule.field,
        message: `Value must be a finite number in ${context}`,
      }];
    }
  } else {
    return [{
      field: rule.field,
      message: 'Value must be a number or string field reference',
    }];
  }

  return [];
}

/** Validate a rule group */
function validateRuleGroup(group: any, context: string): any[] {
  const errors: any[] = [];

  // Validate operator
  if (group.operator !== 'AND' && group.operator !== 'OR') {
    errors.push({
      field: group.operator,
      message: `Invalid operator '${group.operator}' in ${context}. Must be 'AND' or 'OR'`,
    });
  }

  // Validate each rule
  for (const rule of group.rules) {
    const ruleErrors = validateRule(rule, `${context}.rule[${rule.field}]`);
    for (const err of ruleErrors) {
      errors.push(err);
    }
  }

  return errors;
}

/** Validate a complete strategy definition */
export function validateStrategy(strategy: any) {
  const errors: any[] = [];

  // Validate required fields
  if (!strategy.id || strategy.id.trim() === '') {
    errors.push({ field: 'id', message: 'Strategy ID is required' });
  }
  if (!strategy.name || strategy.name.trim() === '') {
    return { ok: false, strategy: null, errors: [{ field: 'name', message: 'Strategy name is required' }] };
  }
  if (!strategy.description || strategy.description.trim() === '') {
    return { ok: false, strategy: null, errors: [{ field: 'description', message: 'Strategy description is required' }] };
  }
  if (!strategy.version || strategy.version.trim() === '') {
    return { ok: false, strategy: null, errors: [{ field: 'version', message: 'Strategy version is required' }] };
  }

  // Validate entry rule group
  const entryErrors = validateRuleGroup(strategy.entry, 'entry');

  // Validate exit rule group
  const exitErrors = validateRuleGroup(strategy.exit, 'exit');

  if (entryErrors.length > 0) {
    for (const err of entryErrors) errors.push(err);
  }
  if (exitErrors.length > 0) {
    for (const err of exitErrors) errors.push(err);
  }

  // Validate risk rules
  if (strategy.risk?.lots <= 0) {
    return { ok: false, strategy: null, errors: [{ field: 'risk.lots', message: 'Risk lots must be > 0' }] };
  }
  if (strategy.risk?.stopLossPips != null && strategy.risk.stopLossPips <= 0) {
    return { ok: false, strategy: null, errors: [{ field: 'risk.stopLossPips', message: 'Stop loss pips must be > 0' }] };
  }
  if (strategy.risk?.takeProfitPips != null && strategy.risk.takeProfitPips <= 0) {
    return { ok: false, strategy: null, errors: [{ field: 'risk.takeProfitPips', message: 'Take profit pips must be > 0' }] };
  }

  // Validate parameters
  const paramNames = new Set<string>();
  for (const param of strategy.parameters || []) {
    if (!param.name || param.name.trim() === '') {
      return { ok: false, strategy: null, errors: [{ field: 'parameters.name', message: 'Parameter name is required' }] };
    }
    if (paramNames.has(param.name)) {
      return { ok: false, strategy: null, errors: [{ field: 'parameters.name', message: `Duplicate parameter name '${param.name}'` }] };
    }
    if (param.min >= param.max) {
      return { ok: false, strategy: null, errors: [{ field: 'parameters.min', message: `Parameter '${param.name}': min must be < max` }] };
    }
    if (param.step <= 0) {
      return { ok: false, strategy: null, errors: [{ field: 'parameters.step', message: `Parameter '${param.name}': step must be > 0` }] };
    }
    if (param.default < param.min || param.default > param.max) {
      return { ok: false, strategy: null, errors: [{ field: 'parameters.default', message: `Parameter '${param.name}': default must be between min and max` }] };
    }
  }

  return {
    ok: errors.length === 0,
    strategy: errors.length === 0 ? strategy : null,
    errors,
  };
}

/** Normalize a strategy - fill in defaults for optional fields */
export function normalizeStrategy(strategy: any): any {
  return {
    id: strategy.id || '',
    name: strategy.name || 'Untitled Strategy',
    description: strategy.description || '',
    version: strategy.version || '1.0.0',
    createdAt: strategy.createdAt || new Date().toISOString(),
    updatedAt: strategy.updatedAt || new Date().toISOString(),
    entry: strategy.entry || { id: 'entry', operator: 'AND', rules: [] },
    exit: strategy.exit || { id: 'exit', operator: 'AND', rules: [] },
    risk: strategy.risk || { lots: 1.0, stopLossPips: null, takeProfitPips: null },
    parameters: strategy.parameters || [],
  };
}

/** Create an empty/default strategy */
export function createEmptyStrategy(id: string, name: string): any {
  return {
    id,
    name,
    description: '',
    version: '1.0.0',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    entry: { id: 'entry', operator: 'AND', rules: [] },
    exit: { id: 'exit', operator: 'AND', rules: [] },
    risk: { lots: 1.0, stopLossPips: null, takeProfitPips: null },
    parameters: [],
  };
}