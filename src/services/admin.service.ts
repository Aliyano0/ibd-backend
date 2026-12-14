import { generatePaginationMeta } from "@utils/pagination.js";
import { reportPeriodStart } from "@utils/karachi-time.js";
import { prisma } from "@config/database.js";
import type { Prisma } from "@prisma/client";
import type {
  DashboardStatsQuery,
  UserListQuery,
  UpdateUserRoleData,
  UpdateUserStatusData,
  LowStockQuery,
} from "@validators/admin.validator.js";
import { NotFoundError, ForbiddenError } from "@utils/errors.js";
import { REVENUE_STATUSES } from "@services/order-filters.js";
import { revokeUserTokens } from "@services/token-revocation.service.js";

// Query blocks used by more than one answer below
const ORDER_CUSTOMER = {
  select: {
    id: true,
    fullName: true,
    email: true,
  },
} satisfies Prisma.UserDefaultArgs;

/** A user row as the role and status changes answer it */
const UPDATED_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

const USER_ACTIVITY_COUNT = {
  select: {
    orders: true,
    reviews: true,
  },
} satisfies Prisma.UserCountOutputTypeDefaultArgs;

/**
 * Get dashboard statistics
 */
export const getDashboardStats = async (query: DashboardStatsQuery) => {
  const { period, startDate, endDate } = query;

  // Calculate date range based on period
  const now = new Date();
  const dateTo: Date = endDate || now;

  const dateFrom: Date = startDate ?? reportPeriodStart(period, now);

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
        in: [...REVENUE_STATUSES],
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
      user: ORDER_CUSTOMER,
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
          in: [...REVENUE_STATUSES],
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
    pagination: generatePaginationMeta(page, limit, total),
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
        _count: USER_ACTIVITY_COUNT,
      },
    }),
    prisma.user.count({ where }),
  ]);

  return {
    users,
    pagination: generatePaginationMeta(page, limit, total),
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
    select: UPDATED_USER_SELECT,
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
    select: UPDATED_USER_SELECT,
  });

  // Spec 053 §3: deactivation must end logins immediately. Reactivation already
  // leaves old tokens behind the raised version, so nothing extra is needed there.
  if (!data.isActive) {
    await revokeUserTokens(userId);
  }

  return updatedUser;
};
