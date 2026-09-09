import { prisma } from '@config/database.js';
import { BadRequestError, NotFoundError, ForbiddenError } from '@utils/errors.js';
import type { Prisma } from '@prisma/client';
import type {
  CreateOrderData,
  UpdateOrderStatusData,
  CancelOrderData,
  OrderQueryData,
} from '@validators/order.validator.js';
import { sendOrderReceiptEmail, sendAdminOrderNotification } from './email.service.js';
import { validatePromoCode } from './promoCode.service.js';
import logger from '@utils/logger.js';

// ============================================
// ORDER SERVICES
// ============================================

/**
 * Create order from user's cart (authenticated) or request body (guest)
 */
export const createOrder = async (data: CreateOrderData, userId?: string) => {
  const isGuest = !userId;

  // Validate guest-specific requirements
  if (isGuest) {
    if (!data.items || data.items.length === 0) {
      throw new BadRequestError('Cart items are required for guest orders');
    }
    if (!data.guestEmail || !data.guestPhone || !data.guestFullName) {
      throw new BadRequestError('Guest contact information (email, phone, full name) is required');
    }
  }

  let orderItems: Array<{
    productId: string;
    variantId: string | null;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    productName: string;
    sku: string;
    variantName: string | null;
    variantAttributes: Record<string, string> | null;
  }> = [];
  let subtotal = 0;
  let cartId: string | null = null;

  if (isGuest) {
    // Guest flow: validate items from request body
    for (const item of data.items!) {
      const product = await prisma.product.findUnique({
        where: { id: item.productId },
        include: { variants: true },
      });

      if (!product || !product.isActive) {
        throw new BadRequestError('Product not available');
      }

      // Check variant if specified
      let variant = null;
      let variantName = null;
      let variantAttributes = null;

      if (item.variantId) {
        variant = await prisma.productVariant.findUnique({
          where: { id: item.variantId },
        });

        if (!variant || !variant.isActive) {
          throw new BadRequestError(`Variant for ${product.name} is not available`);
        }

        if (variant.stockQuantity < item.quantity) {
          throw new BadRequestError(
            `Insufficient stock for "${product.name} - ${variant.name}". Only ${variant.stockQuantity} available`
          );
        }

        variantName = variant.name;
        // Parse attributes string (stored as JSON string in DB)
        try {
          variantAttributes = typeof variant.attributes === 'string'
            ? JSON.parse(variant.attributes)
            : variant.attributes;
        } catch (e) {
          variantAttributes = null;
        }
      } else {
        if (product.stockQuantity < item.quantity) {
          throw new BadRequestError(
            `Insufficient stock for "${product.name}". Only ${product.stockQuantity} available`
          );
        }
      }

      const price = variant ? variant.price : product.price;
      const unitPrice = Number(price);
      const totalPrice = unitPrice * item.quantity;
      subtotal += totalPrice;

      orderItems.push({
        productId: item.productId,
        variantId: item.variantId || null,
        quantity: item.quantity,
        unitPrice,
        totalPrice,
        productName: product.name,
        sku: variant ? variant.sku : product.sku,
        variantName,
        variantAttributes,
      });
    }
  } else {
    // Authenticated flow: get items from user's cart
    const cart = await prisma.cart.findUnique({
      where: { userId },
      include: {
        items: {
          include: {
            product: true,
          },
        },
      },
    });

    if (!cart || cart.items.length === 0) {
      throw new BadRequestError('Cart is empty');
    }

    cartId = cart.id;

    // Validate stock availability and calculate totals
    for (const item of cart.items) {
      // Check if product is active
      if (!item.product.isActive) {
        throw new BadRequestError(`Product "${item.product.name}" is no longer available`);
      }

      // Get variant if variantId exists
      let variant = null;
      let variantName = null;
      let variantAttributes = null;

      if (item.variantId) {
        variant = await prisma.productVariant.findUnique({
          where: { id: item.variantId },
        });

        if (!variant) {
          throw new NotFoundError('Product variant not found');
        }
        if (!variant.isActive) {
          throw new BadRequestError(`Variant "${variant.name}" is no longer available`);
        }
        if (variant.stockQuantity < item.quantity) {
          throw new BadRequestError(
            `Insufficient stock for "${item.product.name} - ${variant.name}". Only ${variant.stockQuantity} available`
          );
        }

        variantName = variant.name;
        // Parse attributes string (stored as JSON string in DB)
        try {
          variantAttributes = typeof variant.attributes === 'string'
            ? JSON.parse(variant.attributes)
            : variant.attributes;
        } catch (e) {
          variantAttributes = null;
        }
      } else {
        if (item.product.stockQuantity < item.quantity) {
          throw new BadRequestError(
            `Insufficient stock for "${item.product.name}". Only ${item.product.stockQuantity} available`
          );
        }
      }

      // Use current price (price at time of order)
      const price = variant ? variant.price : item.product.price;
      const unitPrice = Number(price);
      const totalPrice = unitPrice * item.quantity;
      subtotal += totalPrice;

      orderItems.push({
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        unitPrice,
        totalPrice,
        productName: item.product.name,
        sku: variant ? variant.sku : item.product.sku,
        variantName,
        variantAttributes,
      });
    }
  }

  // Use billing address same as shipping if specified
  const billingAddress =
    data.sameAsShipping || !data.billingAddress ? data.shippingAddress : data.billingAddress;

  // Validate and calculate discount from promo code
  let discountAmount = 0;
  let promoCodeId: string | null = null;

  if (data.promoCode) {
    const promoValidation = await validatePromoCode(
      data.promoCode,
      subtotal,
      userId
    );

    if (!promoValidation.valid) {
      throw new BadRequestError(
        promoValidation.message || 'Invalid promo code'
      );
    }

    discountAmount = promoValidation.discountAmount || 0;
    promoCodeId = promoValidation.promoCodeId || null;

    logger.info('Promo code applied to order', {
      code: data.promoCode,
      discountAmount,
      subtotal,
      userId,
    });
  }

  // Validate and get shipping cost from shipping method
  let shippingCost = 0;
  let shippingMethodId: string | null = null;

  if (data.shippingMethodId) {
    const shippingMethod = await prisma.shippingMethod.findUnique({
      where: { id: data.shippingMethodId },
    });

    if (!shippingMethod) {
      throw new BadRequestError('Invalid shipping method');
    }

    if (!shippingMethod.isActive) {
      throw new BadRequestError('Selected shipping method is no longer available');
    }

    // Conditional pricing — must mirror the frontend (useShippingMethods hook):
    //  - subtotal >= freeShippingThreshold → free (0)
    //  - subtotal <  freeShippingThreshold → conditionalCost (fall back to baseCost)
    //  - no threshold set                  → baseCost
    // `subtotal` here is the cart item total (before discount), same basis the
    // frontend uses when it computes the cost it expects.
    const threshold =
      shippingMethod.freeShippingThreshold != null
        ? Number(shippingMethod.freeShippingThreshold)
        : null;
    const conditionalCost =
      shippingMethod.conditionalCost != null
        ? Number(shippingMethod.conditionalCost)
        : null;
    const baseCost = Number(shippingMethod.baseCost);

    if (threshold !== null) {
      shippingCost = subtotal >= threshold ? 0 : (conditionalCost ?? baseCost);
    } else {
      shippingCost = baseCost;
    }

    shippingMethodId = shippingMethod.id;

    logger.info('Shipping method applied to order', {
      shippingMethodId,
      shippingCost,
      shippingMethodName: shippingMethod.name,
      subtotal,
      threshold,
      conditionalCost,
      baseCost,
    });
  }

  // Calculate final total
  const tax = 0;
  const calculatedTotal = subtotal + shippingCost + tax - discountAmount;

  // Verify expected total if provided (price mismatch detection)
  if (data.expectedTotal !== undefined) {
    const difference = Math.abs(calculatedTotal - data.expectedTotal);

    if (difference > 0.01) {
      logger.warn('Order total mismatch detected', {
        expectedTotal: data.expectedTotal,
        calculatedTotal,
        difference,
        subtotal,
        discountAmount,
        userId,
      });

      throw new BadRequestError(
        'Price mismatch detected. Please refresh your cart and try again.'
      );
    }
  }

  // Create order in transaction
  const order = await prisma.$transaction(async (tx) => {
    // Handle optional account creation for guests
    let newUserId = userId;

    if (isGuest && data.createAccount && data.password) {
      // Check if email already exists
      const existingUser = await tx.user.findUnique({
        where: { email: data.guestEmail! },
      });

      if (existingUser) {
        throw new BadRequestError('Email already registered. Please login instead.');
      }

      // Hash password
      const bcrypt = await import('bcryptjs');
      const hashedPassword = await bcrypt.hash(data.password, 10);

      // Create new user
      const newUser = await tx.user.create({
        data: {
          email: data.guestEmail!,
          password: hashedPassword,
          fullName: data.guestFullName!,
          phoneNumber: data.guestPhone ?? null,
          emailVerified: false,
        },
      });

      newUserId = newUser.id;
      logger.info(`New user account created during checkout: ${newUser.id}`);
    }

    // Create order - COD orders are auto-confirmed, others pending
    const newOrder = await tx.order.create({
      data: {
        userId: newUserId ?? null,
        guestEmail: isGuest && !data.createAccount ? data.guestEmail ?? null : null,
        guestPhone: isGuest && !data.createAccount ? data.guestPhone ?? null : null,
        status: data.paymentMethod === 'COD' ? 'CONFIRMED' : 'PENDING',
        paymentMethod: data.paymentMethod,
        paymentStatus: 'PENDING',
        subtotal,
        shippingCost,
        discountAmount,
        taxAmount: tax,
        total: calculatedTotal,
        promoCodeId: promoCodeId ?? null,
        shippingMethodId: shippingMethodId ?? null,
        shippingAddress: JSON.stringify(data.shippingAddress),
        billingAddress: JSON.stringify(billingAddress),
        notes: data.notes ?? null,
        items: {
          create: orderItems.map(item => ({
            productId: item.productId,
            variantId: item.variantId,
            productName: item.productName,
            sku: item.sku,
            variantName: item.variantName,
            variantAttributes: item.variantAttributes as Prisma.InputJsonValue,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalPrice: item.totalPrice,
          })),
        },
      },
      include: {
        user: true,
        promoCode: true,
        shippingMethod: true,
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                images: {
                  take: 1,
                  orderBy: { displayOrder: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    // Reduce stock for each item atomically (prevents race conditions)
    for (const item of orderItems) {
      if (item.variantId) {
        // Atomic decrement with stock check
        const result = await tx.productVariant.updateMany({
          where: {
            id: item.variantId,
            stockQuantity: {
              gte: item.quantity, // Only update if stock is sufficient
            },
          },
          data: {
            stockQuantity: {
              decrement: item.quantity,
            },
          },
        });

        // If no rows were updated, stock is insufficient
        if (result.count === 0) {
          throw new BadRequestError(
            `Insufficient stock for "${item.productName}". Another order was placed simultaneously. Please try again.`
          );
        }
      } else {
        // Atomic decrement for products without variants
        const result = await tx.product.updateMany({
          where: {
            id: item.productId,
            stockQuantity: {
              gte: item.quantity,
            },
          },
          data: {
            stockQuantity: {
              decrement: item.quantity,
            },
          },
        });

        if (result.count === 0) {
          throw new BadRequestError(
            `Insufficient stock for "${item.productName}". Another order was placed simultaneously. Please try again.`
          );
        }
      }
    }

    // Clear cart for authenticated users
    if (!isGuest && cartId) {
      await tx.cartItem.deleteMany({
        where: { cartId },
      });
    }

    // Increment promo code usage count
    if (promoCodeId) {
      await tx.promoCode.update({
        where: { id: promoCodeId },
        data: {
          usageCount: {
            increment: 1,
          },
        },
      });

      logger.info('Promo code usage incremented', {
        promoCodeId,
        orderId: newOrder.id,
      });
    }

    return newOrder;
  });

  // Send order confirmation email (don't block order creation if email fails)
  try {
    const shippingAddr = JSON.parse(order.shippingAddress as string);
    const customerEmail = order.user?.email || data.guestEmail!;
    const customerName = order.user?.fullName || data.guestFullName!;

    const orderEmailData = {
      orderId: order.id,
      orderNumber: order.orderNumber, // Use orderNumber, not database id
      orderDate: order.createdAt.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      customerName,
      customerEmail,
      userId: order.user?.id ?? order.userId ?? '',
      items: order.items.map((item) => {
        // Parse variant attributes if present
        let variantAttributes = null;
        if (item.variantAttributes) {
          try {
            variantAttributes = typeof item.variantAttributes === 'string'
              ? JSON.parse(item.variantAttributes as string)
              : item.variantAttributes;
          } catch (e) {
            variantAttributes = item.variantAttributes;
          }
        }

        return {
          name: item.productName,
          sku: item.sku,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          totalPrice: Number(item.totalPrice),
          variantName: item.variantName,
          variantAttributes,
        };
      }),
      subtotal: Number(order.subtotal),
      total: Number(order.total),
      paymentMethod: order.paymentMethod,
      shippingAddress: {
        fullName: shippingAddr.fullName || '',
        phoneNumber: shippingAddr.phoneNumber || '',
        addressLine1: shippingAddr.addressLine1 || '',
        addressLine2: shippingAddr.addressLine2,
        city: shippingAddr.city || '',
        postalCode: shippingAddr.postalCode || '',
        country: shippingAddr.country || 'Pakistan',
      },
    };

    // Send customer confirmation email
    await sendOrderReceiptEmail(customerEmail, orderEmailData);
    logger.info(`Order confirmation email sent to customer for order ${order.id}`);

    // Send admin notification email
    await sendAdminOrderNotification(orderEmailData);
    logger.info(`Admin notification email sent for order ${order.id}`);
  } catch (emailError) {
    // Log email error but don't fail the order creation
    logger.error(`Failed to send order emails for order ${order.id}:`, emailError);
  }

  // Parse addresses back to objects for response
  return {
    ...order,
    shippingAddress: JSON.parse(order.shippingAddress as string),
    billingAddress: JSON.parse(order.billingAddress as string),
  };
};

/**
 * Get user's orders
 */
export const getUserOrders = async (userId: string, query: OrderQueryData) => {
  const { page = 1, limit = 10, status, sortBy = 'createdAt', sortOrder = 'desc' } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.OrderWhereInput = { userId };

  if (status) {
    where.status = status;
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                images: {
                  take: 1,
                  orderBy: { displayOrder: 'asc' },
                },
              },
            },
          },
        },
      },
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limitNum,
    }),
    prisma.order.count({ where }),
  ]);

  // Parse addresses
  const ordersWithParsedAddresses = orders.map((order) => ({
    ...order,
    shippingAddress: JSON.parse(order.shippingAddress as string),
    billingAddress: JSON.parse(order.billingAddress as string),
  }));

  return {
    orders: ordersWithParsedAddresses,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

/**
 * Get all orders (admin only)
 */
export const getAllOrders = async (query: OrderQueryData) => {
  const { page = 1, limit = 10, status, userId, startDate, endDate, sortBy = 'createdAt', sortOrder = 'desc' } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.OrderWhereInput = {};

  if (status) {
    where.status = status;
  }

  if (userId) {
    where.userId = userId;
  }

  if (startDate || endDate) {
    where.createdAt = {};
    if (startDate) {
      where.createdAt.gte = startDate;
    }
    if (endDate) {
      where.createdAt.lte = endDate;
    }
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                images: {
                  take: 1,
                  orderBy: { displayOrder: 'asc' },
                },
              },
            },
          },
        },
      },
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limitNum,
    }),
    prisma.order.count({ where }),
  ]);

  // Parse addresses
  const ordersWithParsedAddresses = orders.map((order) => ({
    ...order,
    shippingAddress: JSON.parse(order.shippingAddress as string),
    billingAddress: JSON.parse(order.billingAddress as string),
  }));

  return {
    orders: ordersWithParsedAddresses,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

/**
 * Get order by ID
 */
export const getOrderById = async (orderId: string, userId?: string, isAdmin = false) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
          phoneNumber: true,
        },
      },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              sku: true,
              images: {
                take: 1,
                orderBy: { displayOrder: 'asc' },
              },
            },
          },
        },
      },
    },
  });

  if (!order) {
    throw new NotFoundError('Order not found');
  }

  // Check authorization (users can only view their own orders)
  if (!isAdmin && order.userId !== userId) {
    throw new ForbiddenError('You do not have permission to view this order');
  }

  // Parse addresses
  return {
    ...order,
    shippingAddress: JSON.parse(order.shippingAddress as string),
    billingAddress: JSON.parse(order.billingAddress as string),
  };
};

/**
 * Update order status (admin only)
 */
export const updateOrderStatus = async (orderId: string, data: UpdateOrderStatusData) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
  });

  if (!order) {
    throw new NotFoundError('Order not found');
  }

  // Validate status transition
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED' || order.status === 'REFUNDED') {
    throw new BadRequestError(`Cannot update order with status ${order.status}`);
  }

  // Prepare update data
  const updateData: Prisma.OrderUpdateInput = {
    status: data.status,
    adminNotes: data.notes ?? null,
  };

  // Set deliveredAt timestamp when status changes to DELIVERED
  if (data.status === 'DELIVERED') {
    updateData.deliveredAt = new Date();
  }

  const updatedOrder = await prisma.order.update({
    where: { id: orderId },
    data: updateData,
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
    },
  });

  // Parse addresses
  return {
    ...updatedOrder,
    shippingAddress: JSON.parse(updatedOrder.shippingAddress as string),
    billingAddress: JSON.parse(updatedOrder.billingAddress as string),
  };
};

/**
 * Cancel order
 */
export const cancelOrder = async (orderId: string, userId: string, data: CancelOrderData, isAdmin = false) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: true,
    },
  });

  if (!order) {
    throw new NotFoundError('Order not found');
  }

  // Check authorization
  if (!isAdmin && order.userId !== userId) {
    throw new ForbiddenError('You do not have permission to cancel this order');
  }

  // Validate order can be cancelled
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED' || order.status === 'REFUNDED') {
    throw new BadRequestError(`Cannot cancel order with status ${order.status}`);
  }

  if (!isAdmin && (order.status === 'SHIPPED' || order.status === 'PROCESSING')) {
    throw new BadRequestError('Please contact support to cancel shipped or processing orders');
  }

  // Cancel order and restore stock
  const cancelledOrder = await prisma.$transaction(async (tx) => {
    // Update order status
    const updated = await tx.order.update({
      where: { id: orderId },
      data: {
        status: 'CANCELLED',
        cancelReason: data.reason,
        cancelledAt: new Date(),
      },
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
      },
    });

    // Restore stock for each item
    for (const item of order.items) {
      if (item.variantId) {
        await tx.productVariant.update({
          where: { id: item.variantId },
          data: {
            stockQuantity: {
              increment: item.quantity,
            },
          },
        });
      } else {
        await tx.product.update({
          where: { id: item.productId },
          data: {
            stockQuantity: {
              increment: item.quantity,
            },
          },
        });
      }
    }

    return updated;
  });

  // Parse addresses
  return {
    ...cancelledOrder,
    shippingAddress: JSON.parse(cancelledOrder.shippingAddress as string),
    billingAddress: JSON.parse(cancelledOrder.billingAddress as string),
  };
};

/**
 * Track guest order by email and order number
 */
export const trackGuestOrder = async (email: string, orderNumber: string) => {
  const order = await prisma.order.findFirst({
    where: {
      orderNumber,
      OR: [
        { guestEmail: email },
        { user: { email } }, // Also allow tracking converted orders
      ],
    },
    include: {
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              images: {
                take: 1,
                orderBy: { displayOrder: 'asc' },
              },
            },
          },
        },
      },
    },
  });

  if (!order) {
    throw new NotFoundError('Order not found or email does not match');
  }

  // Return sanitized order (no payment details, no admin notes)
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    items: order.items.map((item) => ({
      id: item.id,
      productName: item.productName,
      sku: item.sku,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      totalPrice: Number(item.totalPrice),
      product: item.product,
    })),
    shippingAddress: JSON.parse(order.shippingAddress as string),
    subtotal: Number(order.subtotal),
    total: Number(order.total),
    trackingNumber: order.trackingNumber,
    estimatedDelivery: order.estimatedDelivery,
    deliveredAt: order.deliveredAt,
    createdAt: order.createdAt,
  };
};
