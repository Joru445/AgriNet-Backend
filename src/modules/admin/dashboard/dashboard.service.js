import { db } from "../../../config/firebase.js";

const RECENT_LIMIT = 5;

function serializeTimestamp(ts) {
  return ts?.toDate?.() ?? ts ?? null;
}

async function getCount(ref) {
  const snapshot = await ref.count().get();
  return snapshot.data().count;
}

async function getRecentDocuments(collectionRef) {
  const snapshot = await db
    .collection(collectionRef)
    .orderBy("createdAt", "desc")
    .limit(RECENT_LIMIT)
    .get();

  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    createdAt: serializeTimestamp(doc.data().createdAt),
  }));
}

export async function getDashboardStats() {
  const [
    totalUsers,
    farmerCount,
    consumerCount,
    adminCount,
    suspendedCount,
    totalProducts,
    availableProducts,
    totalInquiries,
    acceptedInquiries,
    ongoingInquiries,
    completedInquiries,
    cancelledInquiries,
    recentUsers,
    recentProducts,
    recentInquiries,
  ] = await Promise.all([
    getCount(db.collection("users")),
    getCount(db.collection("users").where("role", "==", "farmer")),
    getCount(db.collection("users").where("role", "==", "consumer")),
    getCount(db.collection("users").where("role", "==", "admin")),
    getCount(db.collection("users").where("status", "==", "suspended")),
    getCount(db.collection("products")),
    getCount(db.collection("products").where("available", "==", true)),
    getCount(db.collection("inquiries")),
    getCount(db.collection("inquiries").where("status", "==", "accepted")),
    getCount(db.collection("inquiries").where("status", "==", "ongoing")),
    getCount(db.collection("inquiries").where("status", "==", "completed")),
    getCount(db.collection("inquiries").where("status", "==", "cancelled")),
    getRecentDocuments("users"),
    getRecentDocuments("products"),
    getRecentDocuments("inquiries"),
  ]);

  return {
    stats: {
      users: {
        total: totalUsers,
        farmers: farmerCount,
        consumers: consumerCount,
        admins: adminCount,
        suspended: suspendedCount,
        active: totalUsers - suspendedCount,
      },
      products: {
        total: totalProducts,
        available: availableProducts,
        unavailable: totalProducts - availableProducts,
      },
      inquiries: {
        total: totalInquiries,
        accepted: acceptedInquiries,
        ongoing: ongoingInquiries,
        completed: completedInquiries,
        cancelled: cancelledInquiries,
      },
    },
    recentUsers,
    recentProducts,
    recentInquiries,
  };
}
