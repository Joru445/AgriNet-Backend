import { db } from "../../../config/firebase.js";
import { getConversations } from "../../conversations/conversation.service.js";
import { listFarmerReviews } from "../../reviews/review.service.js";

const RECENT_PRODUCT_LIMIT = 4;
const RECENT_REVIEW_LIMIT = 3;

function serializeTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds != null) return ts.seconds * 1000;
  return null;
}

async function getCount(ref) {
  const snapshot = await ref.count().get();
  return snapshot.data().count;
}

async function getRecentProducts(farmerId) {
  const snapshot = await db
    .collection("products")
    .where("farmerId", "==", farmerId)
    .orderBy("createdAt", "desc")
    .limit(RECENT_PRODUCT_LIMIT)
    .get();

  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      createdAt: serializeTimestamp(data.createdAt),
      expiresAt: serializeTimestamp(data.expiresAt),
      expectedAvailableDate: serializeTimestamp(data.expectedAvailableDate),
      preOrderDeadline: serializeTimestamp(data.preOrderDeadline),
      productRating: Number(
        data.ratingSummary?.average ?? data.productRating ?? 0,
      ),
      reviewCount: Number(data.ratingSummary?.count ?? data.reviewCount ?? 0),
    };
  });
}

async function getReviewerProfiles(reviewerIds) {
  const profiles = new Map();

  await Promise.all(
    reviewerIds.map(async (id) => {
      try {
        const userSnapshot = await db.collection("users").doc(id).get();
        if (userSnapshot.exists) {
          profiles.set(id, { uid: id, ...userSnapshot.data() });
          return;
        }

        const farmerSnapshot = await db.collection("farmers").doc(id).get();
        if (farmerSnapshot.exists) {
          profiles.set(id, { uid: id, role: "farmer", ...farmerSnapshot.data() });
        }
      } catch {
        // Missing reviewer profiles fall back to anonymous.
      }
    }),
  );

  return profiles;
}

async function getRecentReviews(farmerId) {
  const { items: reviews } = await listFarmerReviews(farmerId, {
    page: 1,
    limit: RECENT_REVIEW_LIMIT,
  });

  const reviewerIds = [
    ...new Set(reviews.map((r) => r.reviewerId).filter(Boolean)),
  ];

  const reviewerProfiles = await getReviewerProfiles(reviewerIds);

  return reviews.map((review) => {
    const profile = reviewerProfiles.get(review.reviewerId);

    return {
      ...review,
      reviewer: {
        uid: review.reviewerId,
        fullname: profile?.fullname ?? "",
        username: profile?.username ?? "",
        profilePicture: profile?.profilePicture ?? "",
        verified: profile?.verified === true,
      },
    };
  });
}

/**
 * Authoritative farmer rating.
 *
 * The review system persists the lifetime aggregate to the farmer's document
 * (`farmers/{uid}.rating` and `.reviewCount`) via refreshFarmerRating after
 * every review submission. Reading it here is an O(1) read and avoids scanning
 * the reviews collection on every dashboard load. Farmers with no reviews show
 * 0/0. Legacy farmers whose document was never refreshed will normalize to 0
 * until the next review is submitted.
 */
async function getFarmerRating(farmerId) {
  const snapshot = await db.collection("farmers").doc(farmerId).get();

  if (!snapshot.exists) {
    return { average: 0, count: 0 };
  }

  const data = snapshot.data();

  return {
    average: Number(data.rating ?? 0),
    count: Number(data.reviewCount ?? 0),
  };
}

async function getUnreadMessages(farmerId) {
  const { conversations } = await getConversations(farmerId);

  return conversations.reduce(
    (total, conversation) =>
      total + Number(conversation.unreadCount?.[farmerId] ?? 0),
    0,
  );
}

/**
 * Aggregate the authenticated farmer's dashboard data.
 *
 * Counts are computed server-side with Firestore aggregation queries. All
 * queries are scoped to the farmer's own documents (farmerId field). The
 * caller must pass the UID from the verified Firebase ID token.
 */
export async function getFarmerDashboard(farmerId) {
  const productsRef = db.collection("products");
  const inquiriesRef = db.collection("inquiries");

  const [
    totalProducts,
    availableProducts,
    preorderProducts,
    totalInquiries,
    pendingInquiries,
    acceptedInquiries,
    reservedInquiries,
    ongoingInquiries,
    completedInquiries,
    cancelledInquiries,
    recentProducts,
    recentReviews,
    farmerRating,
    unreadMessages,
  ] = await Promise.all([
    getCount(productsRef.where("farmerId", "==", farmerId)),
    getCount(
      productsRef
        .where("farmerId", "==", farmerId)
        .where("available", "==", true),
    ),
    getCount(
      productsRef
        .where("farmerId", "==", farmerId)
        .where("sellingMode", "==", "preorder"),
    ),
    getCount(inquiriesRef.where("farmerId", "==", farmerId)),
    getCount(
      inquiriesRef
        .where("farmerId", "==", farmerId)
        .where("status", "==", "pending"),
    ),
    getCount(
      inquiriesRef
        .where("farmerId", "==", farmerId)
        .where("status", "==", "accepted"),
    ),
    getCount(
      inquiriesRef
        .where("farmerId", "==", farmerId)
        .where("status", "==", "reserved"),
    ),
    getCount(
      inquiriesRef
        .where("farmerId", "==", farmerId)
        .where("status", "==", "ongoing"),
    ),
    getCount(
      inquiriesRef
        .where("farmerId", "==", farmerId)
        .where("status", "==", "completed"),
    ),
    getCount(
      inquiriesRef
        .where("farmerId", "==", farmerId)
        .where("status", "==", "cancelled"),
    ),
    getRecentProducts(farmerId),
    getRecentReviews(farmerId),
    getFarmerRating(farmerId),
    getUnreadMessages(farmerId),
  ]);

  return {
    summary: {
      products: {
        total: totalProducts,
        available: availableProducts,
        unavailable: totalProducts - availableProducts,
        preorder: preorderProducts,
      },
      inquiries: {
        total: totalInquiries,
        pending: pendingInquiries,
        accepted: acceptedInquiries,
        reserved: reservedInquiries,
        ongoing: ongoingInquiries,
        completed: completedInquiries,
        cancelled: cancelledInquiries,
      },
      reviews: {
        average: farmerRating.average,
        count: farmerRating.count,
      },
      unreadMessages,
    },
    recentProducts,
    recentReviews,
  };
}