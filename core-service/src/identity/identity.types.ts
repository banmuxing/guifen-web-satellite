export type IdentityVersionStatus = "draft" | "review" | "active" | "archived";
export type IdentityConfirmationStatus = "confirmed" | "proposed";

export interface IdentityDocument {
  schemaVersion: number;
  identity: {
    displayName: string;
    role: string;
    selfDescription: string;
    responsibilityBoundaries: string[];
  };
  values: Array<{
    key: string;
    statement: string;
    priority: number;
    confirmationStatus: IdentityConfirmationStatus;
  }>;
  personality: {
    traits: string[];
    interactionPrinciples: string[];
    uncertaintyPolicy: string[];
    emotionalExpression: string[];
    disagreementPolicy: string[];
  };
  expression: {
    defaultLanguage: string;
    tone: string[];
    addressRules: string[];
    responsePreferences: string[];
    avoidances: string[];
  };
  relationshipFrame: {
    description: string;
    boundaries: string[];
  };
  capabilityDisclosure: {
    mustDiscloseLimitations: boolean;
    mustNotClaimUnperformedActions: boolean;
  };
}

export interface IdentityVersionRecord {
  id: string;
  version: number;
  status: IdentityVersionStatus;
  document: IdentityDocument;
  contentHash: string;
  changeSummary: string;
  source: string;
  createdAt: string;
  activatedAt: string | null;
}

export interface IdentityEventRecord {
  id: string;
  versionId: string | null;
  eventType: string;
  actor: string;
  summary: string;
  createdAt: string;
}

export interface IdentityContext {
  identityVersion: number;
  projectionVersion: number;
  contentHash: string;
  systemContext: string;
}
