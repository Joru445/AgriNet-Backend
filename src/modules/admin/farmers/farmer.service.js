import { db } from "../../../config/firebase.js";

export async function setFarmerVerification(uid, verified, requesterUid) {
  if (!uid) {
    const error = new Error("Farmer UID is required.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (typeof verified !== "boolean") {
    const error = new Error("Verification value must be true or false.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  const farmerRef = db.collection("farmers").doc(uid);

  const farmerSnapshot = await farmerRef.get();

  if (!farmerSnapshot.exists) {
    const error = new Error("Farmer not found.");
    error.statusCode = 404;
    error.expose = true;
    throw error;
  }

  await farmerRef.update({
    verified,
    verifiedAt: verified ? new Date() : null,
    verifiedBy: verified ? requesterUid : null,
    updatedAt: new Date(),
  });

  return {
    uid,
    verified,
  };
}