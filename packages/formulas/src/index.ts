/**
 * Motor das fórmulas dos campos (Fase F2a, docs/plano-fase-f-campos-formulas.md): o mesmo código avalia no servidor
 * (backend, ao gravar) e verifica e completa no browser (editor de fórmulas).
 */
export * from "./types";
export { parse, dependencies, MAX_FORMULA_LENGTH, MAX_DEPTH } from "./parser";
export type { Node, BinaryOp, ParseOptions } from "./parser";
export { check, compile, evaluate, equal, fits, isExtensionFunctionName, validationPassed, MAX_STEPS } from "./engine";
export type { CheckOptions, Compiled, EvalEnv } from "./engine";
export { FUNCTIONS, signature, toText, formatDate, parseDate, MAX_TEXT } from "./functions";
export type { CallContext, Category, FunctionDef, Param } from "./functions";
export { toEngineValue, fromEngineValue, ConversionError } from "./convert";
export { rulesToTransformFormula, TRANSFORM_KEYS, formulaNumber, formulaText } from "./rules-formula";
export type { EasyTransforms } from "./rules-formula";
export {
  buildUserFunctions,
  normalizeUserFunction,
  userFunctionShapeError,
  MAX_USER_FUNCTIONS,
  MAX_PARAMS,
  MAX_NESTING,
  MAX_DESCRIPTION,
  MAX_EXAMPLE,
  USER_TYPES,
  RESERVED_NAMES,
} from "./user-functions";
export type { BuiltUserFunctions, UserFunctionError, UserFunctionParam, UserFunctionSource } from "./user-functions";
export { MAX_CODE_FUNCTIONS, codeFunctionDef, codeFunctionPrefix, codeFunctionSignature } from "./code-functions";
export type { CodeFunctionParam, CodeFunctionSignature } from "./code-functions";
export * as pt from "./pt";
export * as dates from "./dates";
export { round15, roundTo, roundToMultiple, formatNumber, parseNumber } from "./numbers";

import { lisbonClock } from "./dates";
/** Agora, em hora de relógio de Lisboa (o `now` das avaliações). */
export const clockNow = (at: Date = new Date()) => lisbonClock(at);
