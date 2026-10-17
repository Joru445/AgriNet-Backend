import {
  getInquiries,
  getInquiryGroupCounts,
  getInquiryById,
  acceptInquiry,
  startTransaction,
  requestCompletion,
  submitProof,
  confirmProof,
  rejectProof,
  cancelInquiry,
  acceptPreorderAgreement,
  advancePreorder,
} from "./inquiry.service.js";
import { db } from "../../config/firebase.js";
import { openRealtimeStream } from "../realtime/realtime.service.js";

function millis(value) { return value?.toMillis?.() ?? (value?.seconds != null ? value.seconds * 1000 : null); }
function streamInquiry(doc) {
  const data = doc.data();
  return { id: doc.id, ...data, createdAt: millis(data.createdAt), statusUpdatedAt: millis(data.statusUpdatedAt) };
}

export async function getInquiriesController(req, res, next) {
  try {
    const cursor = req.query.cursor || null;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const group = req.query.group || null;

    const result = await getInquiries(req.user.uid, req.user.role, { cursor, limit, group });

    res.status(200).json({
      success: true,
      data: result.items,
      pagination: {
        limit: result.items.length,
        cursor: result.cursor,
        hasMore: result.hasMore,
        group: result.group,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getInquiryByIdController(req, res, next) {
  try {
    const inquiry = await getInquiryById(req.params.id, req.user.uid, req.user.role);

    res.status(200).json({
      success: true,
      data: inquiry,
    });
  } catch (error) {
    next(error);
  }
}

export async function getInquiryGroupCountsController(req, res, next) {
  try {
    const counts = await getInquiryGroupCounts(req.user.uid, req.user.role);
    res.status(200).json({ success: true, data: counts });
  } catch (error) { next(error); }
}

export async function acceptInquiryController(req, res, next) {
  try {
    const inquiryId = await acceptInquiry(req.user.uid, req.body);

    res.status(201).json({
      success: true,
      data: { id: inquiryId },
    });
  } catch (error) {
    next(error);
  }
}

export async function startTransactionController(req, res, next) {
  try {
    await startTransaction(req.params.id, req.user.uid, req.user.role);

    res.status(200).json({
      success: true,
      data: { id: req.params.id, status: "ongoing" },
    });
  } catch (error) {
    next(error);
  }
}

export async function requestCompletionController(req, res, next) {
  try {
    await requestCompletion(req.params.id, req.user.uid);

    res.status(200).json({
      success: true,
      data: { id: req.params.id, status: "awaiting_proof" },
    });
  } catch (error) {
    next(error);
  }
}

export async function submitProofController(req, res, next) {
  try {
    await submitProof(req.params.id, req.user.uid, req.body.proof);

    res.status(200).json({
      success: true,
      data: { id: req.params.id, status: "proof_submitted" },
    });
  } catch (error) {
    next(error);
  }
}

export async function confirmProofController(req, res, next) {
  try {
    await confirmProof(req.params.id, req.user.uid);

    res.status(200).json({
      success: true,
      data: { id: req.params.id, status: "completed" },
    });
  } catch (error) {
    next(error);
  }
}

export async function rejectProofController(req, res, next) {
  try {
    await rejectProof(req.params.id, req.user.uid);

    res.status(200).json({
      success: true,
      data: { id: req.params.id, status: "awaiting_proof" },
    });
  } catch (error) {
    next(error);
  }
}

export async function cancelInquiryController(req, res, next) {
  try {
    await cancelInquiry(req.params.id, req.user.uid, req.user.role);

    res.status(200).json({
      success: true,
      data: { id: req.params.id, status: "cancelled" },
    });
  } catch (error) {
    next(error);
  }
}

export async function acceptPreorderAgreementController(req, res, next) {
  try {
    await acceptPreorderAgreement(req.params.id, req.user.uid);
    res.json({ success: true, data: { id: req.params.id, status: "confirmed" } });
  } catch (error) { next(error); }
}
export async function advancePreorderController(req, res, next) {
  try {
    await advancePreorder(req.params.id, req.user.uid, req.params.state);
    res.json({ success: true, data: { id: req.params.id, status: req.params.state } });
  } catch (error) { next(error); }
}

export async function streamInquiriesController(req, res, next) {
  try {
    const field = req.user.role === "farmer" ? "farmerId" : "consumerId";
    let query = db.collection("inquiries").where(field, "==", req.user.uid);
    if (req.query.scope === "actions") {
      const statuses = req.user.role === "farmer"
        ? ["pending", "awaiting_agreement", "proof_submitted", "completed"]
        : ["accepted", "reserved", "confirmed", "ongoing", "awaiting_proof", "completed"];
      query = query.where("status", "in", statuses);
    }
    openRealtimeStream(req, res, (send, fail) => query.orderBy("createdAt", "desc").limit(50)
      .onSnapshot(
        (snapshot) => send(snapshot.docs.map(streamInquiry)),
        (error) => fail("STREAM_ERROR", error),
      ));
  } catch (error) { next(error); }
}
