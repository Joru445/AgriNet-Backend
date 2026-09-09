import { randomUUID } from "node:crypto";

import {
  generateRegistrationOptions,
  verifyRegistrationResponse as verifyRegistrationResponseFn,
  generateAuthenticationOptions,
  verifyAuthenticationResponse as verifyAuthenticationResponseFn,
} from "@simplewebauthn/server";

import { db } from "../../config/firebase.js";
import { webauthnConfig } from "./webauthn.config.js";
import { challengeStore } from "./challenge-store.js";

const PASSKEYS_COLLECTION = "passkeys";

function passkeysCollection(userId) {
  return db
    .collection("users")
    .doc(userId)
    .collection(PASSKEYS_COLLECTION);
}

export async function generateRegistrationOpts(userId, email, displayName) {
  const existingCredentials = await passkeysCollection(userId).get();

  if (existingCredentials.size >= webauthnConfig.maxCredentialsPerUser) {
    throw Object.assign(
      new Error("Maximum number of passkeys reached."),
      { status: 400, expose: true },
    );
  }

  const excludeCredentials = existingCredentials.docs.map((doc) => {
    const data = doc.data();
    return {
      id: data.credentialId,
      transports: data.transports,
    };
  });

  const options = await generateRegistrationOptions({
    rpName: webauthnConfig.rpName,
    rpID: webauthnConfig.rpId,
    userID: new TextEncoder().encode(userId),
    userName: email,
    userDisplayName: displayName || email,
    attestationType: "none",
    excludeCredentials,
    authenticatorSelection: webauthnConfig.authenticatorSelection,
    supportedAlgorithmIDs: webauthnConfig.supportedAlgorithmIDs,
  });

  const stored = challengeStore.set(userId, options.challenge, "registration");
  if (!stored) {
    throw Object.assign(
      new Error("Registration already in progress. Please try again."),
      { status: 409, expose: true },
    );
  }

  return options;
}

export async function verifyRegistrationResponse(userId, response) {
  const challengeEntry = challengeStore.consume(userId, "registration");

  if (!challengeEntry) {
    throw Object.assign(
      new Error("Invalid or expired registration challenge."),
      { status: 400, expose: true },
    );
  }

  let verification;
  try {
    verification = await verifyRegistrationResponseFn({
      response,
      expectedChallenge: challengeEntry.challenge,
      expectedOrigin: webauthnConfig.origin,
      expectedRPID: webauthnConfig.rpId,
    });
  } catch (error) {
    throw Object.assign(
      new Error(error.cause?.message || "Registration verification failed."),
      { status: 400, expose: true },
    );
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw Object.assign(
      new Error("Registration verification failed."),
      { status: 400, expose: true },
    );
  }

  const { credential, credentialDeviceType, credentialBackedUp } =
    verification.registrationInfo;

  const credentialData = {
    credentialId: credential.id,
    publicKey: Array.from(credential.publicKey),
    counter: credential.counter,
    transports: response.response?.transports || [],
    uid: userId,
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp,
    createdAt: Date.now(),
    lastUsedAt: null,
  };

  await passkeysCollection(userId).doc(credential.id).set(credentialData);

  return { verified: true, credentialId: credential.id };
}

export async function generateAuthenticationOpts(email) {
  let allowCredentials = [];

  if (email) {
    const usersSnapshot = await db
      .collection("users")
      .where("email", "==", email)
      .limit(1)
      .get();

    if (!usersSnapshot.empty) {
      const targetUserId = usersSnapshot.docs[0].id;
      const snapshot = await passkeysCollection(targetUserId).get();

      allowCredentials = snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          id: data.credentialId,
          transports: data.transports,
        };
      });
    }
  }

  const options = await generateAuthenticationOptions({
    rpID: webauthnConfig.rpId,
    allowCredentials,
    userVerification: "preferred",
  });

  const challengeKey = randomUUID();

  challengeStore.set(challengeKey, options.challenge, "authentication");

  if (process.env.NODE_ENV !== "production") {
    console.log(
      `[WebAuthn] auth options stored: key=${challengeKey} expiresAt=${Date.now() + 300_000}`,
    );
  }

  return { options, challengeKey };
}

export async function verifyAuthenticationResponse(response, challengeKey) {
  if (process.env.NODE_ENV !== "production") {
    console.log(
      `[WebAuthn] auth verify: key=${challengeKey} storeSize=${challengeStore.entries.size}`,
    );
  }

  const challengeEntry = challengeStore.consume(challengeKey, "authentication");

  if (process.env.NODE_ENV !== "production") {
    console.log(
      `[WebAuthn] auth verify result: found=${Boolean(challengeEntry)}`,
    );
  }

  if (!challengeEntry) {
    throw Object.assign(
      new Error("Invalid or expired authentication challenge."),
      { status: 400, expose: true },
    );
  }

  const credentialId = response.id;

  let credentialRecord = null;
  let credentialUserId = null;

  const userCredential = await db
    .collectionGroup(PASSKEYS_COLLECTION)
    .where("credentialId", "==", credentialId)
    .limit(1)
    .get();

  if (!userCredential.empty) {
    const doc = userCredential.docs[0];
    credentialRecord = doc.data();
    credentialUserId = doc.ref.parent.parent.id;
  }

  if (!credentialRecord) {
    throw Object.assign(
      new Error("Passkey not found."),
      { status: 400, expose: true },
    );
  }

  let verification;
  try {
    verification = await verifyAuthenticationResponseFn({
      response,
      expectedChallenge: challengeEntry.challenge,
      expectedOrigin: webauthnConfig.origin,
      expectedRPID: webauthnConfig.rpId,
      credential: {
        id: credentialRecord.credentialId,
        publicKey: new Uint8Array(credentialRecord.publicKey),
        counter: credentialRecord.counter,
        transports: credentialRecord.transports,
      },
    });
  } catch (error) {
    throw Object.assign(
      new Error(error.cause?.message || "Passkey verification failed."),
      { status: 400, expose: true },
    );
  }

  if (!verification.verified) {
    throw Object.assign(
      new Error("Passkey verification failed."),
      { status: 400, expose: true },
    );
  }

  await passkeysCollection(credentialUserId)
    .doc(credentialId)
    .update({
      counter: verification.authenticationInfo.newCounter,
      lastUsedAt: Date.now(),
    });

  return { verified: true, uid: credentialUserId };
}

export async function getUserPasskeys(userId) {
  const snapshot = await passkeysCollection(userId).get();

  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      credentialId: data.credentialId,
      deviceType: data.deviceType,
      backedUp: data.backedUp,
      transports: data.transports,
      createdAt: data.createdAt,
      lastUsedAt: data.lastUsedAt,
    };
  });
}

export async function deletePasskey(userId, credentialId) {
  const doc = await passkeysCollection(userId).doc(credentialId).get();

  if (!doc.exists) {
    throw Object.assign(
      new Error("Passkey not found."),
      { status: 404, expose: true },
    );
  }

  await passkeysCollection(userId).doc(credentialId).delete();
}
