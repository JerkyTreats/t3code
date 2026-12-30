import {
  AuthAdministrativeClientScopes,
  AuthEnvironmentScopes,
  AuthSessionAuthorityClass,
  AuthWebSocketTicketUse,
  type AuthClientMetadata,
  type AuthEnvironmentScope,
  type ServerAuthSessionMethod,
} from "@t3tools/contracts/auth";
import { AuthClientId, AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";

import * as SessionAuthorityPolicy from "./SessionAuthorityPolicy.ts";
import * as WebSocketTicketAdmission from "./WebSocketTicketAdmission.ts";
import { UnavailableWebSocketTicketError } from "./WebSocketTicketAdmission.ts";
export { UnavailableWebSocketTicketError } from "./WebSocketTicketAdmission.ts";
import {
  SessionTokenExpiredError,
  UnknownSessionTokenError,
  SessionTokenRevokedError,
  SessionClientDisabledError,
  SessionClientDeletedError,
  InvalidSessionExpirationClaimError,
  InvalidSessionAuthorityClassError,
  WebSocketAuthorityForbiddenError,
  WebSocketTokenExpiredError,
  UnknownWebSocketSessionError,
  WebSocketSessionExpiredError,
  WebSocketSessionRevokedError,
} from "./SessionAuthorityPolicy.ts";
export {
  SessionTokenExpiredError,
  UnknownSessionTokenError,
  SessionTokenRevokedError,
  SessionClientDisabledError,
  SessionClientDeletedError,
  InvalidSessionExpirationClaimError,
  InvalidSessionAuthorityClassError,
  WebSocketAuthorityForbiddenError,
  WebSocketTokenExpiredError,
  UnknownWebSocketSessionError,
  WebSocketSessionExpiredError,
  WebSocketSessionRevokedError,
} from "./SessionAuthorityPolicy.ts";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as AuthSessions from "../persistence/AuthSessions.ts";
import type {
  ServerAuthInternalError,
  ServerAuthInvalidCredentialError,
} from "./EnvironmentAuth.ts";
import * as PayloadSigner from "./PayloadSigner.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import {
  REUSABLE_DEV_SESSION_EXPIRES_AT,
  REUSABLE_DEV_SESSION_PREFIX,
  resolveReusableDevAuth,
} from "./ReusableDevAuth.ts";
import {
  base64UrlDecodeUtf8,
  base64UrlEncode,
  resolveLegacySessionCookieName,
  resolveSessionCookieName,
} from "./utils.ts";

export interface IssuedSession {
  readonly clientId: AuthClientId;
  readonly sessionId: AuthSessionId;
  readonly token: string;
  readonly method: ServerAuthSessionMethod;
  readonly authorityClass: AuthSessionAuthorityClass;
  readonly client: AuthClientMetadata;
  readonly expiresAt: DateTime.DateTime;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly proofKeyThumbprint?: string;
}

export interface VerifiedSession {
  readonly clientId: AuthClientId;
  readonly sessionId: AuthSessionId;
  readonly token: string;
  readonly method: ServerAuthSessionMethod;
  readonly authorityClass: AuthSessionAuthorityClass;
  readonly client: AuthClientMetadata;
  readonly expiresAt?: DateTime.DateTime;
  readonly subject: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly proofKeyThumbprint?: string;
  readonly runtimeModeCeiling?: RuntimeMode;
  /** An MCP client that is another T3 Code environment's peer link. */
  readonly peerLink?: true;
}

export interface VerifiedWebSocketTicket extends VerifiedSession {
  readonly audience?: AuthWebSocketTicketUse;
}

export interface ActiveClientSession {
  readonly sessionId: AuthSessionId;
  readonly subject: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly authorityClass: AuthSessionAuthorityClass;
  readonly method: ServerAuthSessionMethod;
  readonly client: AuthClientMetadata;
  readonly issuedAt: DateTime.Utc;
  readonly expiresAt: DateTime.Utc;
  readonly lastConnectedAt: DateTime.Utc | null;
  readonly connected: boolean;
  readonly proofKeyThumbprint?: string;
}

export type SessionCredentialChange =
  | {
      readonly type: "clientUpserted";
      readonly clientSession: ActiveClientSession;
    }
  | {
      readonly type: "clientRemoved";
      readonly sessionId: AuthSessionId;
    };

export class MalformedSessionTokenError extends Schema.TaggedError<MalformedSessionTokenError>()(
  "MalformedSessionTokenError",
  {},
) {
  override get message(): string {
    return "Malformed session token.";
  }
}

export class InvalidSessionTokenSignatureError extends Schema.TaggedError<InvalidSessionTokenSignatureError>()(
  "InvalidSessionTokenSignatureError",
  {},
) {
  override get message(): string {
    return "Invalid session token signature.";
  }
}

export class InvalidSessionTokenPayloadError extends Schema.TaggedError<InvalidSessionTokenPayloadError>()(
  "InvalidSessionTokenPayloadError",
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Invalid session token payload.";
  }
}

export class SessionTokenNotRenewableError extends Schema.TaggedError<SessionTokenNotRenewableError>()(
  "SessionTokenNotRenewableError",
  {
    sessionId: AuthSessionId,
  },
) {
  override get message(): string {
    return "Session token cannot be renewed with this key.";
  }
}

export class MalformedWebSocketTokenError extends Schema.TaggedError<MalformedWebSocketTokenError>()(
  "MalformedWebSocketTokenError",
  {},
) {
  override get message(): string {
    return "Malformed websocket token.";
  }
}

export class InvalidWebSocketTokenSignatureError extends Schema.TaggedError<InvalidWebSocketTokenSignatureError>()(
  "InvalidWebSocketTokenSignatureError",
  {},
) {
  override get message(): string {
    return "Invalid websocket token signature.";
  }
}

export class InvalidWebSocketTokenPayloadError extends Schema.TaggedError<InvalidWebSocketTokenPayloadError>()(
  "InvalidWebSocketTokenPayloadError",
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Invalid websocket token payload.";
  }
}

export const SessionCredentialInvalidError = Schema.Union([
  MalformedSessionTokenError,
  InvalidSessionTokenSignatureError,
  InvalidSessionTokenPayloadError,
  SessionTokenExpiredError,
  UnknownSessionTokenError,
  SessionTokenRevokedError,
  SessionClientDisabledError,
  SessionClientDeletedError,
  InvalidSessionAuthorityClassError,
  WebSocketAuthorityForbiddenError,
  SessionTokenNotRenewableError,
  InvalidSessionExpirationClaimError,
  MalformedWebSocketTokenError,
  InvalidWebSocketTokenSignatureError,
  InvalidWebSocketTokenPayloadError,
  UnavailableWebSocketTicketError,
  WebSocketTokenExpiredError,
  UnknownWebSocketSessionError,
  WebSocketSessionExpiredError,
  WebSocketSessionRevokedError,
]);
export type SessionCredentialInvalidError = typeof SessionCredentialInvalidError.Type;
export const isSessionCredentialInvalidError = Schema.is(SessionCredentialInvalidError);

const sessionCredentialInternalErrorContext = {
  cause: Schema.Defect(),
};

export class SessionClaimsEncodingError extends Schema.TaggedError<SessionClaimsEncodingError>()(
  "SessionClaimsEncodingError",
  {
    sessionId: AuthSessionId,
    operation: Schema.Literals(["encode_session_claims", "encode_websocket_claims"]),
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to encode claims";
  }
}

export class SessionCredentialIssueError extends Schema.TaggedError<SessionCredentialIssueError>()(
  "SessionCredentialIssueError",
  {
    sessionId: Schema.optional(AuthSessionId),
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to issue session credential.";
  }
}

export class SessionCredentialVerificationError extends Schema.TaggedError<SessionCredentialVerificationError>()(
  "SessionCredentialVerificationError",
  {
    sessionId: AuthSessionId,
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to verify session credential.";
  }
}

export class WebSocketTokenIssueError extends Schema.TaggedError<WebSocketTokenIssueError>()(
  "WebSocketTokenIssueError",
  {
    sessionId: AuthSessionId,
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to issue websocket token.";
  }
}

export class WebSocketTokenVerificationError extends Schema.TaggedError<WebSocketTokenVerificationError>()(
  "WebSocketTokenVerificationError",
  {
    sessionId: AuthSessionId,
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to verify websocket token.";
  }
}

export class ActiveSessionsListError extends Schema.TaggedError<ActiveSessionsListError>()(
  "ActiveSessionsListError",
  {
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to list active sessions.";
  }
}

export class SessionRevocationError extends Schema.TaggedError<SessionRevocationError>()(
  "SessionRevocationError",
  {
    sessionId: AuthSessionId,
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to revoke session.";
  }
}

export class OtherSessionsRevocationError extends Schema.TaggedError<OtherSessionsRevocationError>()(
  "OtherSessionsRevocationError",
  {
    currentSessionId: AuthSessionId,
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return "Failed to revoke other sessions.";
  }
}

export class ProofKeySessionsError extends Schema.TaggedError<ProofKeySessionsError>()(
  "ProofKeySessionsError",
  {
    operation: Schema.Literals(["lookup", "revoke"]),
    ...sessionCredentialInternalErrorContext,
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} sessions by proof key.`;
  }
}

export const SessionCredentialInternalError = Schema.Union([
  SessionClaimsEncodingError,
  SessionCredentialIssueError,
  SessionCredentialVerificationError,
  WebSocketTokenIssueError,
  WebSocketTokenVerificationError,
  ActiveSessionsListError,
  SessionRevocationError,
  OtherSessionsRevocationError,
  ProofKeySessionsError,
]);
export type SessionCredentialInternalError = typeof SessionCredentialInternalError.Type;
export const isSessionCredentialInternalError = Schema.is(SessionCredentialInternalError);

export const SessionCredentialError = Schema.Union([
  SessionCredentialInvalidError,
  SessionCredentialInternalError,
]);
export type SessionCredentialError = typeof SessionCredentialError.Type;

/** T3 Connect let a device in. Sessions renewed during an outage keep their first approval. */
export interface ConnectApproval {
  readonly approvedAt: number;
  /** The account sign-in on that device. */
  readonly signInId: string;
  /** Present only when renewing from a signed session during a relay outage. */
  readonly previousSessionId?: AuthSessionId;
}

export class SessionStore extends Context.Service<
  SessionStore,
  {
    readonly cookieName: string;
    readonly legacyCookieName: string | undefined;
    readonly issue: (input?: {
      readonly ttl?: Duration.Duration;
      readonly subject?: string;
      readonly method?: ServerAuthSessionMethod;
      readonly scopes?: ReadonlyArray<AuthEnvironmentScope>;
      readonly authorityClass?: AuthSessionAuthorityClass;
      readonly managementClass?: AuthSessions.AuthClientManagementClass;
      readonly client?: AuthClientMetadata;
      readonly proofKeyThumbprint?: string;
      readonly runtimeModeCeiling?: RuntimeMode;
      readonly peerLink?: boolean;
      readonly replaceActiveForSubjectAndMethod?: boolean;
      readonly replaceSessionId?: AuthSessionId;
      /** Keeps the session alive this long past each renewal; `ttl` then bounds only the token. */
      readonly renewalWindow?: Duration.Duration;
      readonly connectApproval?: ConnectApproval;
    }) => Effect.Effect<
      IssuedSession,
      SessionCredentialInternalError | SessionTokenNotRenewableError
    >;
    readonly assertClientAdmission: (
      sessionId: AuthSessionId,
    ) => Effect.Effect<void, SessionCredentialError>;
    readonly identifySignedAuthority: (
      token: string,
    ) => Effect.Effect<AuthSessionAuthorityClass, SessionCredentialError>;
    /** The approval behind a T3 Connect session, even an expired one, unless it was revoked. */
    readonly readConnectApproval: (
      token: string,
      proofKeyThumbprint: string,
    ) => Effect.Effect<
      ConnectApproval & { readonly scopes: ReadonlyArray<AuthEnvironmentScope> },
      SessionCredentialError
    >;
    /** Trades a renewable token, even an expired one, for a fresh token on the same session. */
    readonly renew: (
      token: string,
      input: {
        readonly proofKeyThumbprint: string;
        readonly ttl: Duration.Duration;
        readonly renewalWindow: Duration.Duration;
        readonly consumeProof: Effect.Effect<
          void,
          ServerAuthInvalidCredentialError | ServerAuthInternalError
        >;
      },
    ) => Effect.Effect<
      IssuedSession,
      SessionCredentialError | ServerAuthInvalidCredentialError | ServerAuthInternalError
    >;
    readonly verify: (token: string) => Effect.Effect<VerifiedSession, SessionCredentialError>;
    /**
     * Moves a live session's expiry to `expiresAt` unless it is already within `step` of it, and
     * returns the expiry it now has. None when it is revoked, expired or missing.
     */
    readonly extend: (
      sessionId: AuthSessionId,
      expiresAt: DateTime.Utc,
      step: Duration.Duration,
    ) => Effect.Effect<Option.Option<DateTime.Utc>, SessionCredentialInternalError>;
    readonly issueWebSocketToken: (
      sessionId: AuthSessionId,
      input?: {
        readonly ttl?: Duration.Duration;
        readonly audience?: AuthWebSocketTicketUse;
        readonly proofKeyThumbprint?: string;
      },
    ) => Effect.Effect<
      {
        readonly token: string;
        readonly expiresAt: DateTime.DateTime;
      },
      SessionCredentialError
    >;
    readonly verifyWebSocketToken: (
      token: string,
    ) => Effect.Effect<VerifiedWebSocketTicket, SessionCredentialError>;
    readonly listActive: () => Effect.Effect<
      ReadonlyArray<ActiveClientSession>,
      SessionCredentialInternalError
    >;
    readonly connectedClientIds: Effect.Effect<
      ReadonlySet<AuthClientId>,
      SessionCredentialInternalError
    >;
    readonly streamChanges: Stream.Stream<SessionCredentialChange>;
    /** Completes when a live socket's session is revoked or expires without a renewal for its DPoP key. */
    readonly awaitInvalidation: (
      sessionId: AuthSessionId,
      proofKeyThumbprint?: string,
    ) => Effect.Effect<void, SessionCredentialVerificationError>;
    readonly revoke: (
      sessionId: AuthSessionId,
      /** Include expired and live Connect sessions for the target's key on operator revocation. */
      options?: { readonly connectSubject: string },
    ) => Effect.Effect<boolean, SessionCredentialInternalError>;
    readonly revokeAllExcept: (
      sessionId: AuthSessionId,
    ) => Effect.Effect<number, SessionCredentialInternalError>;
    readonly proofKeyThumbprintOf: (
      sessionId: AuthSessionId,
    ) => Effect.Effect<Option.Option<string>, SessionCredentialInternalError>;
    /** Revokes every session bound to this DPoP key, so a device it belongs to is cut off now. */
    readonly revokeByProofKey: (
      proofKeyThumbprint: string,
    ) => Effect.Effect<number, SessionCredentialInternalError>;
    readonly markConnected: (sessionId: AuthSessionId) => Effect.Effect<void, never>;
    readonly markDisconnected: (sessionId: AuthSessionId) => Effect.Effect<void, never>;
  }
>()("t3/auth/SessionStore") {}

const SIGNING_SECRET_NAME = "server-signing-key";
const DEFAULT_WEBSOCKET_TOKEN_TTL = Duration.minutes(5);

const SessionClaims = Schema.Struct({
  v: Schema.Literals([1, 2]),
  kind: Schema.Literal("session"),
  sid: AuthSessionId,
  sub: Schema.String,
  scopes: AuthEnvironmentScopes,
  method: Schema.Literals(["browser-session-cookie", "bearer-access-token", "dpop-access-token"]),
  authorityClass: Schema.optionalKey(AuthSessionAuthorityClass),
  jkt: Schema.optionalKey(Schema.String),
  rtc: Schema.optionalKey(RuntimeMode),
  /** Signed, so a client cannot shed its peer link's limits. */
  plk: Schema.optionalKey(Schema.Literal(1)),
  /** Signed, so only sessions issued as renewable can renew. */
  rnw: Schema.optionalKey(Schema.Literal(1)),
  /** Signed, so a client can't change when T3 Connect approved it or for which sign-in. */
  cap: Schema.optionalKey(Schema.Struct({ at: Schema.Number, sid: Schema.String })),
  iat: Schema.Number,
  exp: Schema.Number,
});
type SessionClaims = typeof SessionClaims.Type;

const WebSocketClaims = Schema.Struct({
  v: Schema.Literal(1),
  kind: Schema.Literal("websocket"),
  sid: AuthSessionId,
  nonce: Schema.String.check(Schema.isUUID(4)),
  aud: Schema.optionalKey(AuthWebSocketTicketUse),
  jkt: Schema.optionalKey(Schema.String),
  iat: Schema.Number,
  exp: Schema.Number,
});
type WebSocketClaims = typeof WebSocketClaims.Type;

const decodeSessionClaims = Schema.decodeUnknownEffect(Schema.fromJsonString(SessionClaims), {
  onExcessProperty: "error",
});
const decodeWebSocketClaims = Schema.decodeUnknownEffect(Schema.fromJsonString(WebSocketClaims), {
  onExcessProperty: "error",
});

function createDefaultClientMetadata(): AuthClientMetadata {
  return {
    deviceType: "unknown",
  };
}

function toClientMetadata(record: {
  readonly label: string | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly deviceType: AuthClientMetadata["deviceType"];
  readonly os: string | null;
  readonly browser: string | null;
}): AuthClientMetadata {
  return {
    ...(record.label ? { label: record.label } : {}),
    ...(record.ipAddress ? { ipAddress: record.ipAddress } : {}),
    ...(record.userAgent ? { userAgent: record.userAgent } : {}),
    deviceType: record.deviceType,
    ...(record.os ? { os: record.os } : {}),
    ...(record.browser ? { browser: record.browser } : {}),
  };
}

function toActiveClientSession(input: ActiveClientSession): ActiveClientSession {
  return {
    ...input,
  };
}

export const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const authSessions = yield* AuthSessions.AuthSessionRepository;
  const signer = yield* PayloadSigner.fromSecret(
    yield* secretStore.getOrCreateRandom(SIGNING_SECRET_NAME, 32),
  );
  const connectedSessionsRef = yield* Ref.make(new Map<AuthSessionId, number>());
  const websocketTickets = yield* WebSocketTicketAdmission.make;
  const changesPubSub = yield* PubSub.unbounded<SessionCredentialChange>();
  // Newest session per DPoP key. A live socket moves to it at expiry, so a
  // client that renews its short-lived token keeps its socket.
  const latestSessionByProofKey = new Map<string, AuthSessionId>();
  const cookieInput = {
    mode: serverConfig.mode,
    port: serverConfig.port,
    host: serverConfig.host,
    instanceKey: serverConfig.stateDir,
    environmentId: yield* serverEnvironment.getEnvironmentId,
    development: serverConfig.devUrl !== undefined,
  } as const;
  const cookieName = resolveSessionCookieName(cookieInput);
  const legacyCookieName = resolveLegacySessionCookieName(cookieInput);
  const devAuth = resolveReusableDevAuth(serverConfig);
  if (devAuth) {
    yield* authSessions
      .createIfAbsent({
        sessionId: devAuth.sessionId,
        clientId: AuthClientId.make(devAuth.sessionId),
        subject: "reusable-dev-token",
        authorityClass: "client",
        managementClass: null,
        scopes: AuthAdministrativeClientScopes,
        method: "browser-session-cookie",
        client: {
          label: "Reusable dev token",
          ipAddress: null,
          userAgent: null,
          deviceType: "unknown",
          os: null,
          browser: null,
        },
        issuedAt: yield* DateTime.now,
        expiresAt: REUSABLE_DEV_SESSION_EXPIRES_AT,
      })
      .pipe(
        Effect.mapError(
          (cause) => new SessionCredentialIssueError({ sessionId: devAuth.sessionId, cause }),
        ),
      );
  }

  const emitUpsert = (clientSession: ActiveClientSession) =>
    PubSub.publish(changesPubSub, {
      type: "clientUpserted",
      clientSession,
    }).pipe(Effect.asVoid);

  const emitRemoved = (sessionId: AuthSessionId) =>
    PubSub.publish(changesPubSub, {
      type: "clientRemoved",
      sessionId,
    }).pipe(Effect.asVoid);

  const loadActiveSession = Effect.fn("SessionStore.loadActiveSession")(function* (
    sessionId: AuthSessionId,
  ) {
    const row = yield* authSessions.getById({ sessionId });
    if (Option.isNone(row)) return Option.none<ActiveClientSession>();
    const connectedSessions = yield* Ref.get(connectedSessionsRef);
    const connected = connectedSessions.has(row.value.sessionId);
    const now = yield* DateTime.now;
    if (!SessionAuthorityPolicy.isSessionVisible(row.value, connected, now.epochMilliseconds)) {
      return Option.none<ActiveClientSession>();
    }
    return Option.some(
      toActiveClientSession({
        sessionId: row.value.sessionId,
        subject: row.value.subject,
        authorityClass: SessionAuthorityPolicy.normalizeAuthority(row.value.authorityClass),
        scopes: row.value.scopes,
        method: row.value.method,
        client: toClientMetadata(row.value.client),
        issuedAt: row.value.issuedAt,
        expiresAt: row.value.expiresAt,
        lastConnectedAt: row.value.lastConnectedAt,
        connected,
        ...(row.value.proofKeyThumbprint
          ? { proofKeyThumbprint: row.value.proofKeyThumbprint }
          : {}),
      }),
    );
  });

  const markConnected: SessionStore["Service"]["markConnected"] = (sessionId) =>
    Ref.modify(connectedSessionsRef, (current) => {
      const next = new Map(current);
      const wasDisconnected = !next.has(sessionId);
      next.set(sessionId, (next.get(sessionId) ?? 0) + 1);
      return [wasDisconnected, next] as const;
    }).pipe(
      Effect.flatMap((wasDisconnected) =>
        wasDisconnected
          ? DateTime.now.pipe(
              Effect.flatMap((lastConnectedAt) =>
                authSessions.setLastConnectedAt({
                  sessionId,
                  lastConnectedAt,
                }),
              ),
            )
          : Effect.void,
      ),
      Effect.flatMap(() => loadActiveSession(sessionId)),
      Effect.flatMap((session) =>
        Option.isSome(session) ? emitUpsert(session.value) : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logError("Failed to publish connected-session auth update.").pipe(
          Effect.annotateLogs({
            sessionId,
            cause,
          }),
        ),
      ),
      Effect.withSpan("SessionStore.markConnected"),
    );

  const markDisconnected: SessionStore["Service"]["markDisconnected"] = (sessionId) =>
    Ref.update(connectedSessionsRef, (current) => {
      const next = new Map(current);
      const remaining = (next.get(sessionId) ?? 0) - 1;
      if (remaining > 0) {
        next.set(sessionId, remaining);
      } else {
        next.delete(sessionId);
      }
      return next;
    }).pipe(
      Effect.flatMap(() => loadActiveSession(sessionId)),
      Effect.flatMap((session) =>
        Option.isSome(session) ? emitUpsert(session.value) : emitRemoved(sessionId),
      ),
      Effect.catchCause((cause) =>
        Effect.logError("Failed to publish disconnected-session auth update.").pipe(
          Effect.annotateLogs({
            sessionId,
            cause,
          }),
        ),
      ),
      Effect.withSpan("SessionStore.markDisconnected"),
    );

  const encodeClaims = Schema.encodeEffect(Schema.fromJsonString(SessionClaims));
  const signClaims = Effect.fnUntraced(function* (claims: SessionClaims) {
    const encodedPayload = yield* encodeClaims(claims).pipe(
      Effect.map(base64UrlEncode),
      Effect.mapError(
        (cause) =>
          new SessionCredentialIssueError({
            sessionId: claims.sid,
            cause: new SessionClaimsEncodingError({
              sessionId: claims.sid,
              operation: "encode_session_claims",
              cause,
            }),
          }),
      ),
    );
    return `${encodedPayload}.${yield* signer.sign(encodedPayload)}`;
  });
  const issue: SessionStore["Service"]["issue"] = Effect.fn("SessionStore.issue")(
    function* (input) {
      // The policy supplies authority fields; this host only signs and persists them.
      const issuance = yield* SessionAuthorityPolicy.resolveIssuance(input).pipe(
        Effect.mapError(
          (error) => new SessionCredentialIssueError({ cause: new Error(error.message) }),
        ),
      );
      const { authorityClass } = issuance;
      const sessionId = AuthSessionId.make(
        yield* random
          .uuidV4()
          .pipe(Effect.mapError((cause) => new SessionCredentialIssueError({ cause }))),
      );
      const clientId = AuthClientId.make(
        yield* random
          .uuidV4()
          .pipe(Effect.mapError((cause) => new SessionCredentialIssueError({ cause }))),
      );
      const issuedAt = yield* DateTime.now;
      const expiresAt = DateTime.add(issuedAt, {
        milliseconds: Duration.toMillis(issuance.ttl),
      });
      const sessionExpiresAt = input?.renewalWindow
        ? DateTime.add(issuedAt, { milliseconds: Duration.toMillis(input.renewalWindow) })
        : expiresAt;
      const claims: SessionClaims = {
        v: 1,
        kind: "session",
        sid: sessionId,
        sub: input?.subject ?? "browser",
        scopes: issuance.scopes,
        method: issuance.method,
        authorityClass,
        ...(input?.proofKeyThumbprint ? { jkt: input.proofKeyThumbprint } : {}),
        ...(input?.runtimeModeCeiling ? { rtc: input.runtimeModeCeiling } : {}),
        ...(input?.peerLink === true ? { plk: 1 as const } : {}),
        ...(input?.renewalWindow ? { rnw: 1 as const } : {}),
        ...(input?.connectApproval
          ? { cap: { at: input.connectApproval.approvedAt, sid: input.connectApproval.signInId } }
          : {}),
        iat: issuedAt.epochMilliseconds,
        exp: expiresAt.epochMilliseconds,
      };

      const token = yield* signClaims(claims);
      const client = input?.client ?? createDefaultClientMetadata();
      const sessionRecord = {
        sessionId,
        clientId,
        authorityClass,
        managementClass: issuance.managementClass,
        subject: claims.sub,
        scopes: claims.scopes,
        method: claims.method,
        client: {
          label: client.label ?? null,
          ipAddress: client.ipAddress ?? null,
          userAgent: client.userAgent ?? null,
          deviceType: client.deviceType,
          os: client.os ?? null,
          browser: client.browser ?? null,
        },
        issuedAt,
        expiresAt: sessionExpiresAt,
        ...(claims.jkt ? { proofKeyThumbprint: claims.jkt } : {}),
      } satisfies AuthSessions.CreateAuthSessionInput;
      const mapIssueError = Effect.mapError(
        (cause: unknown) => new SessionCredentialIssueError({ sessionId, cause }),
      );
      const previousSessionId = input?.connectApproval?.previousSessionId;
      let replacedSessionIds: ReadonlyArray<AuthSessionId> = [];
      if (previousSessionId !== undefined) {
        const created = yield* authSessions
          .createFromConnectApproval(sessionRecord, previousSessionId)
          .pipe(mapIssueError);
        if (!created) {
          return yield* new SessionTokenNotRenewableError({ sessionId: previousSessionId });
        }
      } else if (input?.replaceSessionId !== undefined || input?.replaceActiveForSubjectAndMethod) {
        replacedSessionIds = yield* authSessions
          .createReplacingActive({
            session: sessionRecord,
            revokedAt: issuedAt,
            ...(input.replaceSessionId !== undefined
              ? { replaceSessionId: input.replaceSessionId }
              : {}),
          })
          .pipe(mapIssueError);
      } else {
        yield* authSessions.create(sessionRecord).pipe(mapIssueError);
      }
      if (claims.jkt) latestSessionByProofKey.set(claims.jkt, sessionId);
      if (replacedSessionIds.length > 0) {
        yield* Ref.update(connectedSessionsRef, (current) => {
          const next = new Map(current);
          for (const replacedSessionId of replacedSessionIds) {
            next.delete(replacedSessionId);
          }
          return next;
        });
        yield* Effect.forEach(replacedSessionIds, emitRemoved, {
          concurrency: "unbounded",
          discard: true,
        });
      }
      yield* emitUpsert(
        toActiveClientSession({
          sessionId,
          subject: claims.sub,
          scopes: claims.scopes,
          authorityClass,
          method: claims.method,
          client,
          issuedAt,
          expiresAt: sessionExpiresAt,
          lastConnectedAt: null,
          connected: false,
          ...(claims.jkt ? { proofKeyThumbprint: claims.jkt } : {}),
        }),
      );

      return {
        sessionId,
        clientId,
        authorityClass,
        token,
        method: claims.method,
        client,
        expiresAt: expiresAt,
        scopes: claims.scopes,
        ...(claims.jkt ? { proofKeyThumbprint: claims.jkt } : {}),
      } satisfies IssuedSession;
    },
  );

  const readSessionClaims = Effect.fn("SessionStore.readSessionClaims")(function* (token: string) {
    const [encodedPayload, signature] = token.split(".");
    if (!encodedPayload || !signature || token.split(".").length !== 2) {
      return yield* new MalformedSessionTokenError({});
    }

    if (!(yield* signer.verify(encodedPayload, signature))) {
      return yield* new InvalidSessionTokenSignatureError({});
    }

    const claims = yield* decodeSessionClaims(base64UrlDecodeUtf8(encodedPayload)).pipe(
      Effect.mapError((cause) => new InvalidSessionTokenPayloadError({ cause })),
    );

    return claims;
  });

  const verify: SessionStore["Service"]["verify"] = Effect.fn("SessionStore.verify")(
    function* (token) {
      if (devAuth?.matches(token)) {
        const row = yield* authSessions
          .getById({ sessionId: devAuth.sessionId })
          .pipe(
            Effect.mapError(
              (cause) =>
                new SessionCredentialVerificationError({ sessionId: devAuth.sessionId, cause }),
            ),
          );
        if (Option.isNone(row)) {
          return yield* new UnknownSessionTokenError({ sessionId: devAuth.sessionId });
        }
        yield* SessionAuthorityPolicy.assertClientAdmission(
          devAuth.sessionId,
          row.value,
          yield* DateTime.now,
        );
        return {
          clientId: row.value.clientId,
          authorityClass: SessionAuthorityPolicy.normalizeAuthority(row.value.authorityClass),
          sessionId: row.value.sessionId,
          token,
          method: row.value.method,
          client: toClientMetadata(row.value.client),
          expiresAt: row.value.expiresAt,
          subject: row.value.subject,
          scopes: row.value.scopes,
        } satisfies VerifiedSession;
      }
      const claims = yield* readSessionClaims(token);

      const observedAt = yield* DateTime.now;
      // A peer link's session renews while it is used and its token is never
      // reissued, so the session row holds its deadline, not the token.
      const rowHoldsDeadline = claims.plk === 1;

      const row = yield* authSessions
        .getById({ sessionId: claims.sid })
        .pipe(
          Effect.mapError(
            (cause) => new SessionCredentialVerificationError({ sessionId: claims.sid, cause }),
          ),
        );
      const { state, authorityClass } = yield* SessionAuthorityPolicy.verifySessionAuthority(
        claims,
        Option.getOrUndefined(row),
      );
      // Revocation is reported before expiry, so a revoked client learns why it was refused.
      const expiresAt = rowHoldsDeadline
        ? yield* SessionAuthorityPolicy.decodeExpirationClaim(claims.sid, claims.exp)
        : yield* SessionAuthorityPolicy.verifyClaimExpiration(
            claims.sid,
            claims.exp,
            observedAt,
            "session",
          );
      if (state.expiresAt.epochMilliseconds <= observedAt.epochMilliseconds) {
        return yield* new SessionTokenExpiredError({
          sessionId: claims.sid,
          expiresAt: state.expiresAt,
          observedAt,
        });
      }

      return {
        clientId: state.clientId,
        authorityClass,
        sessionId: claims.sid,
        token,
        method: claims.method,
        client: toClientMetadata(state.client),
        expiresAt: rowHoldsDeadline ? state.expiresAt : expiresAt,
        subject: claims.sub,
        scopes: state.scopes,
        ...(claims.jkt ? { proofKeyThumbprint: claims.jkt } : {}),
        ...(claims.rtc ? { runtimeModeCeiling: claims.rtc } : {}),
        ...(claims.plk === 1 ? { peerLink: true as const } : {}),
      } satisfies VerifiedSession;
    },
  );

  const assertClientAdmission: SessionStore["Service"]["assertClientAdmission"] = Effect.fn(
    "SessionStore.assertClientAdmission",
  )(function* (sessionId) {
    const row = yield* authSessions
      .getById({ sessionId })
      .pipe(
        Effect.mapError((cause) => new SessionCredentialVerificationError({ sessionId, cause })),
      );
    const observedAt = yield* DateTime.now;
    yield* SessionAuthorityPolicy.assertClientAdmission(
      sessionId,
      Option.getOrUndefined(row),
      observedAt,
    );
  });

  const extend: SessionStore["Service"]["extend"] = Effect.fn("SessionStore.extend")(
    function* (sessionId, expiresAt, step) {
      const now = yield* DateTime.now;
      // The step is checked in the update, so of two uses that read the same expiry one writes.
      const extended = yield* authSessions.extend({
        sessionId,
        expiresAt,
        now,
        onlyIfExpiresBy: DateTime.subtract(expiresAt, { milliseconds: Duration.toMillis(step) }),
      });
      if (!extended) {
        const row = yield* authSessions.getById({ sessionId });
        return Option.filter(
          Option.map(row, (current) => current.expiresAt),
          (current) =>
            Option.exists(row, (session) => session.revokedAt === null) &&
            DateTime.isGreaterThan(current, now),
        );
      }
      const session = yield* loadActiveSession(sessionId);
      if (Option.isSome(session)) yield* emitUpsert(session.value);
      return Option.some(expiresAt);
    },
    (effect, sessionId) =>
      Effect.mapError(
        effect,
        (cause) => new SessionCredentialVerificationError({ sessionId, cause }),
      ),
  );

  const readConnectApproval: SessionStore["Service"]["readConnectApproval"] = Effect.fn(
    "SessionStore.readConnectApproval",
  )(function* (token, proofKeyThumbprint) {
    const claims = yield* readSessionClaims(token);
    const { sid, jkt, cap } = claims;
    if (cap === undefined || jkt !== proofKeyThumbprint) {
      return yield* new SessionTokenNotRenewableError({ sessionId: sid });
    }
    const row = yield* authSessions
      .getById({ sessionId: sid })
      .pipe(
        Effect.mapError(
          (cause) => new SessionCredentialVerificationError({ sessionId: sid, cause }),
        ),
      );
    const { state } = yield* SessionAuthorityPolicy.verifySessionAuthority(
      claims,
      Option.getOrUndefined(row),
    );
    return { approvedAt: cap.at, signInId: cap.sid, scopes: state.scopes, previousSessionId: sid };
  });

  const renew: SessionStore["Service"]["renew"] = Effect.fn("SessionStore.renew")(
    function* (token, input) {
      const [encodedPayload, signature, extra] = token.split(".");
      if (!encodedPayload || !signature || extra !== undefined) {
        return yield* new MalformedSessionTokenError({});
      }
      if (!(yield* signer.verify(encodedPayload, signature))) {
        return yield* new InvalidSessionTokenSignatureError({});
      }
      const claims = yield* decodeSessionClaims(base64UrlDecodeUtf8(encodedPayload)).pipe(
        Effect.mapError((cause) => new InvalidSessionTokenPayloadError({ cause })),
      );
      // The token's own expiry is ignored here: the session row's expiry is the renewal window.
      if (claims.rnw !== 1 || claims.jkt !== input.proofKeyThumbprint) {
        return yield* new SessionTokenNotRenewableError({ sessionId: claims.sid });
      }
      const row = yield* authSessions
        .getById({ sessionId: claims.sid })
        .pipe(
          Effect.mapError(
            (cause) => new SessionCredentialVerificationError({ sessionId: claims.sid, cause }),
          ),
        );
      // Renewal rechecks the same admission authority as verification: a revoked
      // session or a disabled/deleted device cannot trade its key for a new token.
      const { state, authorityClass } = yield* SessionAuthorityPolicy.verifySessionAuthority(
        claims,
        Option.getOrUndefined(row),
      );
      const now = yield* DateTime.now;
      if (state.expiresAt.epochMilliseconds <= now.epochMilliseconds) {
        return yield* new SessionTokenExpiredError({
          sessionId: claims.sid,
          expiresAt: state.expiresAt,
          observedAt: now,
        });
      }
      yield* input.consumeProof;
      const expiresAt = DateTime.add(now, { milliseconds: Duration.toMillis(input.ttl) });
      const extended = yield* authSessions
        .extend({
          sessionId: claims.sid,
          expiresAt: DateTime.add(now, { milliseconds: Duration.toMillis(input.renewalWindow) }),
          now,
        })
        .pipe(
          Effect.mapError(
            (cause) => new SessionCredentialIssueError({ sessionId: claims.sid, cause }),
          ),
        );
      // A revoke can land between the read above and the update.
      if (!extended) {
        return yield* new SessionTokenNotRenewableError({ sessionId: claims.sid });
      }
      const renewedToken = yield* signClaims({
        ...claims,
        iat: now.epochMilliseconds,
        exp: expiresAt.epochMilliseconds,
      });
      const session = yield* loadActiveSession(claims.sid).pipe(
        Effect.mapError(
          (cause) => new SessionCredentialVerificationError({ sessionId: claims.sid, cause }),
        ),
      );
      if (Option.isSome(session)) yield* emitUpsert(session.value);
      return {
        clientId: state.clientId,
        authorityClass,
        sessionId: claims.sid,
        token: renewedToken,
        method: claims.method,
        client: toClientMetadata(state.client),
        expiresAt,
        scopes: state.scopes,
        proofKeyThumbprint: input.proofKeyThumbprint,
      } satisfies IssuedSession;
    },
  );

  const encodeWsClaims = Schema.encodeEffect(Schema.fromJsonString(WebSocketClaims));
  const issueWebSocketToken: SessionStore["Service"]["issueWebSocketToken"] = Effect.fn(
    "SessionStore.issueWebSocketToken",
  )(function* (sessionId, input) {
    const row = yield* authSessions
      .getById({ sessionId })
      .pipe(Effect.mapError((cause) => new WebSocketTokenIssueError({ sessionId, cause })));
    const now = yield* DateTime.now;
    yield* SessionAuthorityPolicy.assertWebSocketTicketIssuance(
      sessionId,
      Option.getOrUndefined(row),
      now,
    );
    const nonce = yield* random
      .uuidV4()
      .pipe(Effect.mapError((cause) => new WebSocketTokenIssueError({ sessionId, cause })));
    const issuedAt = yield* DateTime.now;
    const expiresAt = DateTime.add(issuedAt, {
      milliseconds: Duration.toMillis(input?.ttl ?? DEFAULT_WEBSOCKET_TOKEN_TTL),
    });
    const claims: WebSocketClaims = {
      v: 1,
      kind: "websocket",
      sid: sessionId,
      nonce,
      ...(input?.audience ? { aud: input.audience } : {}),
      ...(input?.proofKeyThumbprint ? { jkt: input.proofKeyThumbprint } : {}),
      iat: issuedAt.epochMilliseconds,
      exp: expiresAt.epochMilliseconds,
    };
    const encodedPayload = yield* encodeWsClaims(claims).pipe(
      Effect.map(base64UrlEncode),
      Effect.mapError(
        (cause) =>
          new WebSocketTokenIssueError({
            sessionId,
            cause: new SessionClaimsEncodingError({
              sessionId,
              operation: "encode_websocket_claims",
              cause,
            }),
          }),
      ),
    );
    const signature = yield* signer.sign(encodedPayload);
    const registeredAt = yield* DateTime.now;
    yield* websocketTickets
      .register({ nonce, sessionId, expiresAt: claims.exp }, registeredAt)
      .pipe(Effect.mapError((cause) => new WebSocketTokenIssueError({ sessionId, cause })));
    return {
      token: `${encodedPayload}.${signature}`,
      expiresAt,
    };
  });

  const verifyWebSocketToken: SessionStore["Service"]["verifyWebSocketToken"] = Effect.fn(
    "SessionStore.verifyWebSocketToken",
  )(function* (token) {
    const [encodedPayload, signature, extra] = token.split(".");
    if (!encodedPayload || !signature || extra !== undefined) {
      return yield* new MalformedWebSocketTokenError({});
    }

    if (!(yield* signer.verify(encodedPayload, signature))) {
      return yield* new InvalidWebSocketTokenSignatureError({});
    }

    const claims = yield* decodeWebSocketClaims(base64UrlDecodeUtf8(encodedPayload)).pipe(
      Effect.mapError((cause) => new InvalidWebSocketTokenPayloadError({ cause })),
    );
    if (claims.sid.startsWith(REUSABLE_DEV_SESSION_PREFIX) && claims.sid !== devAuth?.sessionId) {
      return yield* new UnknownWebSocketSessionError({ sessionId: claims.sid });
    }

    const observedAt = yield* DateTime.now;
    yield* SessionAuthorityPolicy.verifyClaimExpiration(
      claims.sid,
      claims.exp,
      observedAt,
      "websocket",
    );

    const row = yield* authSessions
      .getById({ sessionId: claims.sid })
      .pipe(
        Effect.mapError(
          (cause) => new WebSocketTokenVerificationError({ sessionId: claims.sid, cause }),
        ),
      );
    const admittedAt = yield* DateTime.now;
    yield* SessionAuthorityPolicy.verifyClaimExpiration(
      claims.sid,
      claims.exp,
      admittedAt,
      "websocket",
    );
    const { state, authorityClass } = yield* SessionAuthorityPolicy.verifyWebSocketSession(
      claims.sid,
      Option.getOrUndefined(row),
      admittedAt,
    );
    yield* websocketTickets.consume(
      { nonce: claims.nonce, sessionId: claims.sid, expiresAt: claims.exp },
      admittedAt,
    );
    return {
      clientId: state.clientId,
      authorityClass,
      sessionId: state.sessionId,
      token,
      method: state.method,
      client: toClientMetadata(state.client),
      expiresAt: state.expiresAt,
      subject: state.subject,
      scopes: state.scopes,
      ...(claims.aud ? { audience: claims.aud } : {}),
      ...(claims.jkt ? { proofKeyThumbprint: claims.jkt } : {}),
    } satisfies VerifiedWebSocketTicket;
  });

  const listActive: SessionStore["Service"]["listActive"] = Effect.fn("SessionStore.listActive")(
    function* () {
      const now = yield* DateTime.now;
      const connectedSessions = yield* Ref.get(connectedSessionsRef);
      const rows = yield* authSessions.listActive({
        now,
        connectedSessionIds: Array.from(connectedSessions.keys()),
      });

      return rows.filter(SessionAuthorityPolicy.isClientEnabled).map((row) =>
        toActiveClientSession({
          sessionId: row.sessionId,
          subject: row.subject,
          authorityClass: SessionAuthorityPolicy.normalizeAuthority(row.authorityClass),
          scopes: row.scopes,
          method: row.method,
          client: toClientMetadata(row.client),
          issuedAt: row.issuedAt,
          expiresAt: row.expiresAt,
          lastConnectedAt: row.lastConnectedAt,
          connected: connectedSessions.has(row.sessionId),
          ...(row.proofKeyThumbprint ? { proofKeyThumbprint: row.proofKeyThumbprint } : {}),
        }),
      );
    },
    Effect.mapError((cause) => new ActiveSessionsListError({ cause })),
  );

  const publishRevocations = Effect.fnUntraced(function* (ids: ReadonlyArray<AuthSessionId>) {
    if (ids.length === 0) return;
    yield* Ref.update(connectedSessionsRef, (current) => {
      const next = new Map(current);
      for (const sessionId of ids) next.delete(sessionId);
      return next;
    });
    yield* Effect.forEach(ids, emitRemoved, { discard: true });
  });

  const revoke: SessionStore["Service"]["revoke"] = Effect.fn("SessionStore.revoke")(
    function* (sessionId, options) {
      const revokedAt = yield* DateTime.now;
      const revokedSessionIds = yield* authSessions
        .revoke({ ...options, sessionId, revokedAt })
        .pipe(Effect.mapError((cause) => new SessionRevocationError({ sessionId, cause })));
      yield* publishRevocations(revokedSessionIds);
      return revokedSessionIds.length > 0;
    },
  );

  const proofKeyThumbprintOf: SessionStore["Service"]["proofKeyThumbprintOf"] = (sessionId) =>
    authSessions
      .getProofKeyThumbprint({ sessionId })
      .pipe(Effect.mapError((cause) => new ProofKeySessionsError({ operation: "lookup", cause })));

  const revokeByProofKey: SessionStore["Service"]["revokeByProofKey"] = Effect.fn(
    "SessionStore.revokeByProofKey",
  )(function* (proofKeyThumbprint) {
    const revokedAt = yield* DateTime.now;
    const revokedSessionIds = yield* authSessions
      .revokeByProofKey({ proofKeyThumbprint, revokedAt })
      .pipe(Effect.mapError((cause) => new ProofKeySessionsError({ operation: "revoke", cause })));
    yield* publishRevocations(revokedSessionIds);
    return revokedSessionIds.length;
  });

  const revokeAllExcept: SessionStore["Service"]["revokeAllExcept"] = Effect.fn(
    "SessionStore.revokeAllExcept",
  )(function* (sessionId) {
    const revokedAt = yield* DateTime.now;
    const revokedSessionIds = yield* authSessions
      .revokeAllExcept({
        currentSessionId: sessionId,
        revokedAt,
      })
      .pipe(
        Effect.mapError(
          (cause) => new OtherSessionsRevocationError({ currentSessionId: sessionId, cause }),
        ),
      );
    if (revokedSessionIds.length > 0) {
      yield* Ref.update(connectedSessionsRef, (current) => {
        const next = new Map(current);
        for (const revokedSessionId of revokedSessionIds) {
          next.delete(revokedSessionId);
        }
        return next;
      });
      yield* Effect.forEach(
        revokedSessionIds,
        (revokedSessionId) => emitRemoved(revokedSessionId),
        {
          concurrency: "unbounded",
          discard: true,
        },
      );
    }
    return revokedSessionIds.length;
  });

  const awaitInvalidation = Effect.fn(function* (
    sessionId: AuthSessionId,
    proofKeyThumbprint?: string,
  ) {
    return yield* Effect.scoped(
      Effect.gen(function* () {
        // Subscribe before reading: revocation can race with the WebSocket upgrade.
        const subscription = yield* PubSub.subscribe(changesPubSub);
        const readRow = (id: AuthSessionId) =>
          authSessions
            .getById({ sessionId: id })
            .pipe(
              Effect.mapError(
                (cause) => new SessionCredentialVerificationError({ sessionId: id, cause }),
              ),
            );
        const original = yield* readRow(sessionId);
        if (Option.isNone(original)) return;
        // Media tickets carry no proof key, so their streams follow the session's own.
        const renewalKey =
          proofKeyThumbprint ??
          Option.getOrUndefined(
            yield* authSessions
              .getProofKeyThumbprint({ sessionId })
              .pipe(
                Effect.mapError(
                  (cause) => new SessionCredentialVerificationError({ sessionId, cause }),
                ),
              ),
          );
        // Revoking any session the socket has used closes it. Events only wake this loop
        // and the rows decide: revocations are written before they are published, and
        // clientRemoved also reports an expired session losing its last socket.
        const chain = [sessionId];
        const nextRemoval = Effect.gen(function* () {
          while (true) {
            const change = yield* PubSub.take(subscription);
            if (change.type === "clientRemoved" && chain.includes(change.sessionId)) return;
          }
        });
        let current = original.value;
        while (true) {
          const rows = yield* Effect.forEach(chain, readRow);
          if (rows.some((row) => Option.isNone(row) || row.value.revokedAt !== null)) return;
          // Renewal moves a session's expiry in place, so the snapshot can be stale.
          const currentRow = rows.at(-1);
          if (currentRow !== undefined && Option.isSome(currentRow)) current = currentRow.value;
          const now = yield* DateTime.now;
          const remaining = current.expiresAt.epochMilliseconds - now.epochMilliseconds;
          if (remaining > 0) {
            yield* Effect.raceFirst(nextRemoval, Effect.sleep(Duration.millis(remaining)));
            continue;
          }
          // A renewal can land between the read above and the clock sample.
          const latest = yield* readRow(current.sessionId);
          if (
            Option.isSome(latest) &&
            latest.value.expiresAt.epochMilliseconds > current.expiresAt.epochMilliseconds
          ) {
            current = latest.value;
            continue;
          }
          const successorId =
            renewalKey === undefined ? undefined : latestSessionByProofKey.get(renewalKey);
          if (successorId === undefined || successorId === current.sessionId) return;
          const successor = yield* readRow(successorId);
          // The socket keeps its original scopes, so the renewal must still grant all of them.
          if (
            Option.isNone(successor) ||
            successor.value.subject !== original.value.subject ||
            !original.value.scopes.every((scope) => successor.value.scopes.includes(scope))
          ) {
            return;
          }
          chain.push(successorId);
          current = successor.value;
        }
      }),
    );
  });

  return SessionStore.of({
    cookieName,
    legacyCookieName,
    issue,
    readConnectApproval,
    renew,
    extend,
    verify,
    assertClientAdmission,
    identifySignedAuthority: Effect.fn("SessionStore.identifySignedAuthority")(function (token) {
      return readSessionClaims(token).pipe(
        Effect.map((claims) => SessionAuthorityPolicy.normalizeAuthority(claims.authorityClass)),
      );
    }),
    issueWebSocketToken,
    verifyWebSocketToken,
    listActive,
    connectedClientIds: Effect.gen(function* () {
      const connected = yield* Ref.get(connectedSessionsRef);
      const now = yield* DateTime.now;
      const rows = yield* authSessions.listActive({
        now,
        connectedSessionIds: Array.from(connected.keys()),
      });
      return new Set(
        rows
          .filter(
            (row) => connected.has(row.sessionId) && SessionAuthorityPolicy.isClientEnabled(row),
          )
          .map((row) => row.clientId),
      );
    }).pipe(Effect.mapError((cause) => new ActiveSessionsListError({ cause }))),
    awaitInvalidation,
    get streamChanges() {
      return Stream.fromPubSub(changesPubSub);
    },
    revoke,
    revokeAllExcept,
    proofKeyThumbprintOf,
    revokeByProofKey,
    markConnected,
    markDisconnected,
  });
});

export const layer = Layer.effect(SessionStore, make).pipe(Layer.provideMerge(AuthSessions.layer));
