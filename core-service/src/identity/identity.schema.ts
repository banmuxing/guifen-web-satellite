import type { IdentityConfirmationStatus, IdentityDocument } from "./identity.types.js";

export class IdentityValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityValidationError";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireObject(value: unknown, name: string): Record<string, unknown> {
  if (!isObject(value)) throw new IdentityValidationError(`${name} must be an object`);
  return value;
}

function requireString(value: unknown, name: string, max = 4000): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new IdentityValidationError(`${name} must be a non-empty string of at most ${max} characters`);
  }
  return value;
}

function requireStringArray(value: unknown, name: string, maxItems = 40): string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new IdentityValidationError(`${name} must be an array with at most ${maxItems} items`);
  }
  return value.map((item, index) => requireString(item, `${name}[${index}]`, 1000));
}

export function validateIdentityDocument(input: unknown): IdentityDocument {
  const root = requireObject(input, "document");
  if (root.schemaVersion !== 1) throw new IdentityValidationError("schemaVersion must be 1");

  const identity = requireObject(root.identity, "identity");
  const valuesRaw = root.values;
  if (!Array.isArray(valuesRaw) || valuesRaw.length > 30) {
    throw new IdentityValidationError("values must be an array with at most 30 items");
  }
  const values = valuesRaw.map((item, index) => {
    const value = requireObject(item, `values[${index}]`);
    if (!Number.isInteger(value.priority) || (value.priority as number) < 1 || (value.priority as number) > 100) {
      throw new IdentityValidationError(`values[${index}].priority must be an integer from 1 to 100`);
    }
    if (value.confirmationStatus !== "confirmed" && value.confirmationStatus !== "proposed") {
      throw new IdentityValidationError(`values[${index}].confirmationStatus is invalid`);
    }
    return {
      key: requireString(value.key, `values[${index}].key`, 100),
      statement: requireString(value.statement, `values[${index}].statement`, 2000),
      priority: value.priority as number,
      confirmationStatus: value.confirmationStatus as IdentityConfirmationStatus
    };
  });

  const valueKeys = new Set<string>();
  for (const value of values) {
    if (valueKeys.has(value.key)) {
      throw new IdentityValidationError(`values contains duplicate key: ${value.key}`);
    }
    valueKeys.add(value.key);
  }

  const personality = requireObject(root.personality, "personality");
  const expression = requireObject(root.expression, "expression");
  const relationshipFrame = requireObject(root.relationshipFrame, "relationshipFrame");
  const capabilityDisclosure = requireObject(root.capabilityDisclosure, "capabilityDisclosure");

  if (typeof capabilityDisclosure.mustDiscloseLimitations !== "boolean" ||
      typeof capabilityDisclosure.mustNotClaimUnperformedActions !== "boolean") {
    throw new IdentityValidationError("capabilityDisclosure flags must be boolean");
  }

  return {
    schemaVersion: 1,
    identity: {
      displayName: requireString(identity.displayName, "identity.displayName", 100),
      role: requireString(identity.role, "identity.role", 500),
      selfDescription: requireString(identity.selfDescription, "identity.selfDescription", 2000),
      responsibilityBoundaries: requireStringArray(identity.responsibilityBoundaries, "identity.responsibilityBoundaries")
    },
    values,
    personality: {
      traits: requireStringArray(personality.traits, "personality.traits"),
      interactionPrinciples: requireStringArray(personality.interactionPrinciples, "personality.interactionPrinciples"),
      uncertaintyPolicy: requireStringArray(personality.uncertaintyPolicy, "personality.uncertaintyPolicy"),
      emotionalExpression: requireStringArray(personality.emotionalExpression, "personality.emotionalExpression"),
      disagreementPolicy: requireStringArray(personality.disagreementPolicy, "personality.disagreementPolicy")
    },
    expression: {
      defaultLanguage: requireString(expression.defaultLanguage, "expression.defaultLanguage", 100),
      tone: requireStringArray(expression.tone, "expression.tone"),
      addressRules: requireStringArray(expression.addressRules, "expression.addressRules"),
      responsePreferences: requireStringArray(expression.responsePreferences, "expression.responsePreferences"),
      avoidances: requireStringArray(expression.avoidances, "expression.avoidances")
    },
    relationshipFrame: {
      description: requireString(relationshipFrame.description, "relationshipFrame.description", 2000),
      boundaries: requireStringArray(relationshipFrame.boundaries, "relationshipFrame.boundaries")
    },
    capabilityDisclosure: {
      mustDiscloseLimitations: capabilityDisclosure.mustDiscloseLimitations,
      mustNotClaimUnperformedActions: capabilityDisclosure.mustNotClaimUnperformedActions
    }
  };
}
