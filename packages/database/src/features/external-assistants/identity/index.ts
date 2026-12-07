export {
  authenticateExternalKey,
  createExternalAssistantRepository,
  externalAssistantFirstContactHint,
  hashExternalKey,
  type AuthenticatedExternalAssistant,
  type CreatedExternalKey,
  type ExternalAssistantIdentity,
} from "./repository";
export { externalAssistantRepositories, type ExternalAssistantRepositories } from "./committed";
export {
  authenticateExternalOAuth,
  disconnectExternalOAuth,
  ensureExternalOAuthResource,
  externalOAuthClientName,
  externalOAuthConsentTarget,
  recordExternalOAuthConsent,
  type ExternalConsentRefusal,
} from "./oauth-connection";
export {
  externalIdentityColumns,
  liveExternalAssistant,
  selectLiveExternalAssistant,
} from "./live-identity";
