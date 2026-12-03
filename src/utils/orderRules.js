/**
 * Rules shared by the Play Zone and Restaurant & Cafe orders.
 * An order has two independent tracks: the ORDER status (pending, completed, cancelled; restaurant orders also processing)
 * and the PAYMENT status (pending, pending_verification, paid, failed, refunded). "Confirmed" is no longer a status:
 * old records that still hold it are read as they are, but it can no longer be written.
 *   - A website order starts with status "pending" and payment "pending". The client can never ask for more.
 *   - An order can be completed only when its payment is paid (a cancelled or already completed one never).
 *   - Loyalty points are given once, when the order is completed AND paid, whichever happens last.
 */
const NEW_STATUS = "pending";
const NEW_PAYMENT_STATUS = "pending";
const PAYMENT_STATUSES = ["pending", "pending_verification", "paid", "failed", "refunded"];

const isPending = (order) => !!order && order.status === "pending";

// Completing an order (the gate / reception action): not while the payment is not paid, never a cancelled or completed one
const completeBlock = (order, nextPaymentStatus) => {
    if (!order) return null;
    const pay = nextPaymentStatus || order.paymentStatus;
    if (order.status === "cancelled") return { code: "ORDER_CANCELLED", message: "This order is cancelled and cannot be completed" };
    if (order.status === "completed" || order.status === "delivered" || order.used === true) return { code: "ORDER_COMPLETED", message: "This order is already completed" };
    if (pay !== "paid") return { code: "PAYMENT_NOT_PAID", message: "The payment must be paid before the order can be completed" };
    return null;
};

// Points are earned when the order is completed (or delivered) AND its payment is paid
const earnsPoints = (order) => {
    if (!order) return false;
    return ["completed", "delivered"].includes(order.status) && order.paymentStatus === "paid";
};

module.exports = { NEW_STATUS, NEW_PAYMENT_STATUS, PAYMENT_STATUSES, isPending, completeBlock, earnsPoints };
