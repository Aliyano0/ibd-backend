import { prisma } from "@config/database.js";
import type { Prisma } from "@prisma/client";
import type {
  DashboardStatsQuery,
  ReportsQuery,
  UserListQuery,
  UpdateUserRoleData,
  UpdateUserStatusData,
  LowStockQuery,
} from "@validators/admin.validator.js";
import { NotFoundError, ForbiddenError } from "@utils/errors.js";
import { revokeUserTokens } from "@services/token-revocation.service.js";

/**
 * Get dashboard statistics
 */
export const getDashboardStats = async (query: DashboardStatsQuery) => {
  const { period, startDate, endDate } = query;

  // Calculate date range based on period
  const now = new Date();
  let dateFrom: Date;
  const dateTo: Date = endDate || now;

  if (startDate) {
    dateFrom = startDate;
  } else {
    switch (period) {
      case "daily":
        dateFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case "weekly":
        dateFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case "monthly":
        dateFrom = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case "yearly":
        dateFrom = new Date(now.getFullYear(), 0, 1);
        break;
      default:
        dateFrom = new Date(now.getFullYear(), now.getMonth(), 1);
    }
  }

  // Get total orders count
  const totalOrders = await prisma.order.count({
    where: {
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  // Get pending orders count
  const pendingOrders = await prisma.order.count({
    where: {
      status: "PENDING",
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  // Get confirmed orders count
  const confirmedOrders = await prisma.order.count({
    where: {
      status: "CONFIRMED",
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  // Get processing orders count
  const processingOrders = await prisma.order.count({
    where: {
      status: "PROCESSING",
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  // Get shipped orders count
  const shippedOrders = await prisma.order.count({
    where: {
      status: "SHIPPED",
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  // Get delivered orders count
  const deliveredOrders = await prisma.order.count({
    where: {
      status: "DELIVERED",
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  // Get cancelled orders count
  const cancelledOrders = await prisma.order.count({
    where: {
      status: "CANCELLED",
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  // Calculate total revenue from completed orders
  const revenueResult = await prisma.order.aggregate({
    where: {
      status: {
        in: ["DELIVERED", "PROCESSING", "SHIPPED", "CONFIRMED"],
      },
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
    _sum: {
      total: true,
    },
  });

  const totalRevenue = revenueResult._sum.total || 0;

  // Get recent orders (last 10)
  const recentOrders = await prisma.order.findMany({
    take: 10,
    orderBy: {
      createdAt: "desc",
    },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
        },
      },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
  });

  // Get top-selling products
  const topProducts = await prisma.orderItem.groupBy({
    by: ["productId"],
    _sum: {
      quantity: true,
    },
    _count: {
      productId: true,
    },
    orderBy: {
      _sum: {
        quantity: "desc",
      },
    },
    take: 10,
    where: {
      order: {
        status: {
          in: ["DELIVERED", "PROCESSING", "SHIPPED", "CONFIRMED"],
        },
        createdAt: {
          gte: dateFrom,
          lte: dateTo,
        },
      },
    },
  });

  // Fetch product details for top products
  const productIds = topProducts.map((item) => item.productId);
  const products = await prisma.product.findMany({
    where: {
      id: {
        in: productIds,
      },
    },
    select: {
      id: true,
      name: true,
      slug: true,
      price: true,
      stockQuantity: true,
    },
  });

  const topSellingProducts = topProducts.map((item) => {
    const product = products.find((p) => p.id === item.productId);
    return {
      product,
      totalQuantitySold: item._sum.quantity || 0,
      totalOrders: item._count.productId,
    };
  });

  // Get low stock products count
  const lowStockProducts = await prisma.product.findMany({
    where: {
      isActive: true,
    },
    select: {
      stockQuantity: true,
      lowStockThreshold: true,
    },
  });

  const lowStockCount = lowStockProducts.filter(
    (p) => p.stockQuantity <= p.lowStockThreshold,
  ).length;

  // Get total customers
  const totalCustomers = await prisma.user.count({
    where: {
      role: "USER",
    },
  });

  // Get new customers in period
  const newCustomers = await prisma.user.count({
    where: {
      role: "USER",
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
  });

  return {
    period,
    dateRange: {
      from: dateFrom,
      to: dateTo,
    },
    orders: {
      total: totalOrders,
      pending: pendingOrders,
      confirmed: confirmedOrders,
      processing: processingOrders,
      shipped: shippedOrders,
      delivered: deliveredOrders,
      cancelled: cancelledOrders,
    },
    revenue: {
      total: Number(totalRevenue),
      currency: "PKR",
    },
    customers: {
      total: totalCustomers,
      new: newCustomers,
    },
    lowStockCount,
    recentOrders,
    topSellingProducts,
  };
};

/**
 * Get low stock products
 */
export const getLowStockProducts = async (query: LowStockQuery) => {
  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 20;
  const threshold = query.threshold ? Number(query.threshold) : undefined;
  const skip = (page - 1) * limit;

  // Fetch all active products
  const allProducts = await prisma.product.findMany({
    where: {
      isActive: true,
    },
    include: {
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
      images: {
        take: 1,
        orderBy: {
          displayOrder: "asc",
        },
      },
    },
    orderBy: {
      stockQuantity: "asc",
    },
  });

  // Filter products based on threshold
  const filteredProducts = threshold
    ? allProducts.filter((p) => p.stockQuantity <= threshold)
    : allProducts.filter((p) => p.stockQuantity <= p.lowStockThreshold);

  const total = filteredProducts.length;
  const products = filteredProducts.slice(skip, skip + limit);

  return {
    products,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

/**
 * Get all users with filtering and search
 */
export const getUsers = async (query: UserListQuery) => {
  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 20;
  const { search, role, isActive, sortBy = "createdAt", sortOrder = "desc" } = query;
  const skip = (page - 1) * limit;

  // Build where clause
  const where: Prisma.UserWhereInput = {};

  if (search) {
    where.OR = [
      { fullName: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
      { phoneNumber: { contains: search, mode: "insensitive" } },
    ];
  }

  if (role) {
    where.role = role;
  }

  if (isActive !== undefined) {
    where.isActive = isActive;
  }

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      orderBy: {
        [sortBy]: sortOrder,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        phoneNumber: true,
        role: true,
        isActive: true,
        emailVerified: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            orders: true,
            reviews: true,
          },
        },
      },
    }),
    prisma.user.count({ where }),
  ]);

  return {
    users,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

/**
 * Update user role
 */
export const updateUserRole = async (userId: string, data: UpdateUserRoleData) => {
  // Check if user exists
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  // Never leave the shop without an active admin: demoting the last one would lock everyone out of Users,
  // Features and Shipping with no way back except the database (spec 048).
  if (user.role === "ADMIN" && data.role !== "ADMIN") {
    const otherActiveAdmins = await prisma.user.count({
      where: { role: "ADMIN", isActive: true, id: { not: userId } },
    });
    if (otherActiveAdmins < 1) {
      throw new ForbiddenError("Cannot change the role of the last active admin");
    }
  }

  // Update user role
  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: {
      role: data.role,
    },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  // Spec 053 §3: an old access token carries the old role. End all logins so a
  // demotion takes effect before the 15-minute token expires.
  await revokeUserTokens(userId);

  return updatedUser;
};

/**
 * Update user status (activate/deactivate)
 */
export const updateUserStatus = async (userId: string, data: UpdateUserStatusData) => {
  // Check if user exists
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  // Prevent deactivating the last admin
  if (!data.isActive && user.role === "ADMIN") {
    const adminCount = await prisma.user.count({
      where: {
        role: "ADMIN",
        isActive: true,
      },
    });

    if (adminCount <= 1) {
      throw new ForbiddenError("Cannot deactivate the last active admin user");
    }
  }

  // Update user status
  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: {
      isActive: data.isActive,
    },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  // Spec 053 §3: deactivation must end logins immediately. Reactivation already
  // leaves old tokens behind the raised version, so nothing extra is needed there.
  if (!data.isActive) {
    await revokeUserTokens(userId);
  }

  return updatedUser;
};

/**
 * Generate sales report
 */
export const generateSalesReport = async (query: ReportsQuery) => {
  const { period, startDate, endDate } = query;

  // Calculate date range
  const now = new Date();
  let dateFrom: Date;
  const dateTo: Date = endDate || now;

  if (startDate) {
    dateFrom = startDate;
  } else {
    switch (period) {
      case "daily":
        dateFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case "weekly":
        dateFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case "monthly":
        dateFrom = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      default:
        dateFrom = new Date(now.getFullYear(), now.getMonth(), 1);
    }
  }

  // Get orders in date range
  const orders = await prisma.order.findMany({
    where: {
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
    },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
        },
      },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
            },
          },
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  // Calculate totals
  const totalOrders = orders.length;
  const totalRevenue = orders.reduce((sum, order) => sum + Number(order.total), 0);
  const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

  // Group by status
  const ordersByStatus = orders.reduce(
    (acc, order) => {
      acc[order.status] = (acc[order.status] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  // Group by payment method
  const ordersByPaymentMethod = orders.reduce(
    (acc, order) => {
      acc[order.paymentMethod] = (acc[order.paymentMethod] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  return {
    period,
    dateRange: {
      from: dateFrom,
      to: dateTo,
    },
    summary: {
      totalOrders,
      totalRevenue,
      averageOrderValue,
      ordersByStatus,
      ordersByPaymentMethod,
    },
    orders: orders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      displayNumber: order.displayNumber,
      status: order.status,
      paymentMethod: order.paymentMethod,
      totalAmount: Number(order.total),
      customer: order.user,
      itemCount: order.items.length,
      createdAt: order.createdAt,
    })),
  };
};

/**
 * Generate inventory report
 */
export const generateInventoryReport = async () => {
  // Get all active products
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
    },
    include: {
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
    orderBy: {
      name: "asc",
    },
  });

  // Calculate totals
  const totalProducts = products.length;
  const totalStockValue = products.reduce(
    (sum, product) => sum + Number(product.price) * product.stockQuantity,
    0,
  );
  const lowStockProducts = products.filter(
    (product) => product.stockQuantity <= product.lowStockThreshold,
  ).length;
  const outOfStockProducts = products.filter((product) => product.stockQuantity === 0).length;

  return {
    summary: {
      totalProducts,
      totalStockValue,
      lowStockProducts,
      outOfStockProducts,
    },
    products: products.map((product) => ({
      id: product.id,
      name: product.name,
      sku: product.sku,
      category:
        product.categories && product.categories.length > 0
          ? product.categories.map((pc) => pc.category.name).join(", ")
          : "Uncategorized",
      price: Number(product.price),
      stockQuantity: product.stockQuantity,
      lowStockThreshold: product.lowStockThreshold,
      stockValue: Number(product.price) * product.stockQuantity,
      status:
        product.stockQuantity === 0
          ? "OUT_OF_STOCK"
          : product.stockQuantity <= product.lowStockThreshold
            ? "LOW_STOCK"
            : "IN_STOCK",
    })),
  };
};

/**
 * Generate customer report
 */
export const generateCustomerReport = async (query: ReportsQuery) => {
  const { period, startDate, endDate } = query;

  // Calculate date range
  const now = new Date();
  let dateFrom: Date;
  const dateTo: Date = endDate || now;

  if (startDate) {
    dateFrom = startDate;
  } else {
    switch (period) {
      case "daily":
        dateFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case "weekly":
        dateFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case "monthly":
        dateFrom = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      default:
        dateFrom = new Date(now.getFullYear(), now.getMonth(), 1);
    }
  }

  // Get all customers with their order stats
  const customers = await prisma.user.findMany({
    where: {
      role: "USER",
    },
    include: {
      orders: {
        where: {
          createdAt: {
            gte: dateFrom,
            lte: dateTo,
          },
        },
      },
      _count: {
        select: {
          orders: true,
          reviews: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  // Calculate customer lifetime value and stats
  const customerData = customers.map((customer) => {
    const totalSpent = customer.orders.reduce((sum, order) => sum + Number(order.total), 0);
    const ordersInPeriod = customer.orders.length;

    return {
      id: customer.id,
      fullName: customer.fullName,
      email: customer.email,
      phoneNumber: customer.phoneNumber,
      isActive: customer.isActive,
      totalOrders: customer._count.orders,
      ordersInPeriod,
      totalReviews: customer._count.reviews,
      totalSpent,
      averageOrderValue: ordersInPeriod > 0 ? totalSpent / ordersInPeriod : 0,
      joinedAt: customer.createdAt,
    };
  });

  // Calculate summary
  const totalCustomers = customerData.length;
  const activeCustomers = customerData.filter((c) => c.isActive).length;
  const customersWithOrders = customerData.filter((c) => c.ordersInPeriod > 0).length;
  const totalRevenue = customerData.reduce((sum, c) => sum + c.totalSpent, 0);

  return {
    period,
    dateRange: {
      from: dateFrom,
      to: dateTo,
    },
    summary: {
      totalCustomers,
      activeCustomers,
      customersWithOrders,
      totalRevenue,
    },
    customers: customerData,
  };
};
