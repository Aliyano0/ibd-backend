import type { Request, Response, NextFunction } from "express";
import * as orderService from "@services/order.service.js";
import { listCourierNames as listCourierNamesFromService } from "@services/courier/courier.service.js";
import { createManualOrderWithIdempotency } from "@services/manual-order.service.js";
import { createOrderWithIdempotency } from "@services/idempotency.service.js";
import { checkoutIdempotencyRequired } from "@config/idempotency.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import { isStaffRequest } from "@utils/admin-request.js";
import { ForbiddenError } from "@utils/errors.js";
import {
  orderQuerySchema,
  type CancelOrderData,
  type CreateManualOrderData,
  type CreateOrderData,
  type MarkItemWrappedData,
  type TrackOrderData,
  type UpdateOrderPaymentStatusData,
  type UpdateOrderStatusData,
  type UpsertShipmentData,
} from "@validators/order.validator.js";
import logger from "@utils/logger.js";
import { ipForLog } from "@utils/ip-for-log.js";

// ============================================
// ORDER CONTROLLERS
// ============================================

/**
 * Create order from cart (authenticated) or request body (guest)
 */
export const createOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // The route's `validateBody` has replaced the body with the schema's output.
    const body = req.body as CreateOrderData;

    // Honeypot validation - must be first
    if (body._honeypot) {
      logger.warn("[Security] Honeypot triggered", {
        ip: ipForLog(req.ip),
        userAgent: req.get("user-agent"),
        honeypotValue: body._honeypot,
      });
      res.status(400).json({
        success: false,
        message: "Invalid submission",
      });
      return;
    }

    // Remove honeypot from body
    delete body._honeypot;

    // Get userId if authenticated (optional for guest)
    const userId = req.user?.id;

    // Spec 053 §5: an optional key makes a retried checkout return the same
    // order instead of creating a second one. Absent on the old storefront.
    const idempotencyKey = req.get("idempotency-key")?.trim() || undefined;

    // Spec 053 §5 / rollout decision 2026-11-30: required by default. The env
    // switch only exists as a temporary rollback during the cutover.
    const { order } = await createOrderWithIdempotency(body, userId, idempotencyKey, {
      requireKey: checkoutIdempotencyRequired(),
    });
    sendCreated(res, order, "Order created successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Get user's orders
 */
export const getUserOrders = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;

    // Parse and validate query parameters
    const query = orderQuerySchema.parse(req.query);

    const result = await orderService.getUserOrders(userId, query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get all orders (admin only)
 */
export const getAllOrders = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Parse and validate query parameters
    const query = orderQuerySchema.parse(req.query);

    const result = await orderService.getAllOrders(query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get order by ID
 */
export const getOrderById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const userId = req.user!.id;
    // Staff (admin or moderator) may open any customer's order (spec 048)
    const isAdmin = isStaffRequest(req);
    const order = await orderService.getOrderById(orderId, userId, isAdmin);
    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
};

/**
 * Update order status (admin only)
 */
export const updateOrderStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const body = req.body as UpdateOrderStatusData;
    // Refunds are an admin decision (spec 048): a moderator can confirm, ship, deliver or cancel, not refund.
    if (body.status === "REFUNDED" && req.user?.role !== "ADMIN") {
      throw new ForbiddenError("Only an admin can mark an order as refunded");
    }
    const order = await orderService.updateOrderStatus(orderId, body, req.user?.id);
    sendSuccess(res, order, "Order status updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Spec 055 §5 — save/edit a shipment, or add a re-send with ?newShipment=true.
 */
export const upsertShipment = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const newShipment = req.query.newShipment === "true";
    const order = await orderService.saveOrderShipment(orderId, req.body as UpsertShipmentData, {
      newShipment,
      staffId: req.user!.id,
    });
    sendSuccess(res, order, newShipment ? "Re-send recorded" : "Shipment saved");
  } catch (error) {
    next(error);
  }
};

/**
 * Spec 055 §3 / frontend 052 §1 — distinct courier names already used, for a datalist.
 */
export const listCourierNames = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const names = await listCourierNamesFromService();
    sendSuccess(res, { names });
  } catch (error) {
    next(error);
  }
};

/**
 * Mark a gift-wrapped line as wrapped / not wrapped (admin only — spec 047).
 */
export const setOrderItemWrapped = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const itemId = getStringParam(req.params.itemId, "item ID");
    const { wrapped } = req.body as MarkItemWrappedData;
    const item = await orderService.setOrderItemWrapped(orderId, itemId, Boolean(wrapped));
    sendSuccess(res, item, "Gift wrap status updated");
  } catch (error) {
    next(error);
  }
};

/**
 * Update payment status manually (admin only) — mark COD payment collected.
 */
export const updateOrderPaymentStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const body = req.body as UpdateOrderPaymentStatusData;
    if (body.paymentStatus === "REFUNDED" && req.user?.role !== "ADMIN") {
      throw new ForbiddenError("Only an admin can mark a payment as refunded");
    }
    const order = await orderService.updateOrderPaymentStatus(orderId, body);
    sendSuccess(res, order, "Payment status updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Cancel order
 */
export const cancelOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const userId = req.user!.id;
    const isAdmin = isStaffRequest(req);
    const order = await orderService.cancelOrder(
      orderId,
      userId,
      req.body as CancelOrderData,
      isAdmin,
    );
    sendSuccess(res, order, "Order cancelled successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Track guest order by email and order number
 */
export const trackGuestOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email, orderNumber } = req.body as TrackOrderData;
    const order = await orderService.trackGuestOrder(email, orderNumber);
    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
};

/**
 * Create a manual order from the staff dashboard (spec 054 §4.3).
 * requireStaff applied on the route. Idempotency-Key required.
 */
export const createManualOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const staffUserId = req.user!.id;
    const idempotencyKey = req.get("idempotency-key")?.trim() || undefined;
    const { order } = await createManualOrderWithIdempotency(
      req.body as CreateManualOrderData,
      staffUserId,
      idempotencyKey,
      { requireKey: checkoutIdempotencyRequired() },
    );
    sendCreated(res, order, "Order created successfully");
  } catch (error) {
    next(error);
  }
};
