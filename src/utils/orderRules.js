/**
 * Rules shared by every order and booking request created from the website.
 *   - It starts with status "pending" and payment status "pending". The client can never ask for more:
 *     reception / the admin confirms it and sets the payment later.
 *   - While it is pending, its tickets are not redeemable at the gate.
 *   - Loyalty points are given once, when the order is confirmed or paid, never at creation.
 */
const NEW_STATUS = "pending";
const NEW_PAYMENT_STATUS = "pending";
const PAYMENT_STATUSES = ["pending", "pending_verification", "paid", "failed", "refunded"];

const isPending = (order) => !!order && order.status === "pending";

// Redeem at the gate: not while the order waits for confirmation, never a cancelled one
const redeemBlock = (order) => {
    if (!order) return null;
    if (order.status === "pending") return { code: "ORDER_PENDING", message: "This order is still pending confirmation and payment, so it cannot be redeemed yet" };
    if (order.status === "cancelled") return { code: "ORDER_CANCELLED", message: "This order is cancelled and cannot be redeemed" };
    return null;
};

// Points are earned when the order is confirmed (or done) or its payment is paid, and not when it is dead
const earnsPoints = (order) => {
    if (!order) return false;
    if (order.status === "cancelled" || ["failed", "refunded"].includes(order.paymentStatus)) return false;
    return ["confirmed", "completed"].includes(order.status) || order.paymentStatus === "paid";
};

module.exports = { NEW_STATUS, NEW_PAYMENT_STATUS, PAYMENT_STATUSES, isPending, redeemBlock, earnsPoints };
